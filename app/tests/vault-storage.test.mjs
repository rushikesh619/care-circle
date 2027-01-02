import test from 'node:test';
import assert from 'node:assert/strict';
import { assertPrivateBucket, scan } from '../server/vault-storage.mts';
import { createObjectStore } from '../server/vault-object-store.mts';
import { Readable } from 'node:stream';
import { createServer } from 'node:net';
import { createHash } from 'node:crypto';

test('storage guard requires versioning and every public access block flag', () => {
  const safe = {
    BlockPublicAcls: true,
    IgnorePublicAcls: true,
    BlockPublicPolicy: true,
    RestrictPublicBuckets: true,
  };
  assert.doesNotThrow(() => assertPrivateBucket('Enabled', safe));
  for (const state of ['Suspended', undefined, ''])
    assert.throws(() => assertPrivateBucket(state, safe), /VAULT_BUCKET_UNSAFE/);
  for (const flag of Object.keys(safe))
    assert.throws(
      () => assertPrivateBucket('Enabled', { ...safe, [flag]: false }),
      /VAULT_BUCKET_UNSAFE/,
    );
  assert.throws(() => assertPrivateBucket('Enabled', undefined), /VAULT_BUCKET_UNSAFE/);
});

const bytes = Buffer.from('%PDF-1.7\n%%EOF\n');
const u = {
  _id: 'fixture',
  stagingKey: 'staging/fixture',
  mimeType: 'application/pdf',
  sizeBytes: bytes.length,
  checksum: createHash('sha256').update(bytes).digest('hex'),
  expiresAt: new Date(Date.now() + 60000),
};
const body = (value = bytes, version = 'v1') => ({
  Body: Readable.from([value]),
  ContentLength: value.length,
  VersionId: version,
});
const error = (status) =>
  Object.assign(new Error('fixture'), { $metadata: { httpStatusCode: status } });
function harness(replies, scanner = async () => {}, scanState) {
  const calls = [];
  const client = {
    async send(command) {
      calls.push({ command: command.constructor.name, input: command.input });
      assert.ok(replies.length, 'Unexpected storage request');
      const result = replies.shift();
      if (result instanceof Error) throw result;
      return result;
    },
  };
  return {
    calls,
    store: createObjectStore('fixture-bucket', async () => client, scanner, scanState),
  };
}
test('storage promotes only after scan and uses conditional write and exact version', async () => {
  let scanned = false;
  const { store, calls } = harness(
    [
      body(),
      { VersionId: 'v2' },
      body(bytes, 'v2'),
      {
        VersionId: 'v2',
        ContentLength: bytes.length,
      },
    ],
    async (value) => {
      assert.deepEqual(value, bytes);
      scanned = true;
    },
  );
  const d = await store.validateObject(u);
  assert.equal(scanned, true);
  assert.deepEqual(d, {
    objectKey: 'validated/fixture',
    objectVersion: 'v2',
    stagingVersion: 'v1',
    scanState: 'CLEAN',
  });
  assert.equal(calls[1].input.IfNoneMatch, '*');
  assert.equal(calls[1].input.ServerSideEncryption, 'AES256');
  assert.deepEqual(await store.content({ ...u, ...d }), bytes);
  assert.equal(calls[2].input.VersionId, 'v2');
  assert.equal(await store.exists({ ...u, ...d }), true);
});
test('pilot policy records NOT_SCANNED and still enforces signature and size checks', async () => {
  const { store, calls } = harness([body(), { VersionId: 'v2' }], async () => {}, 'NOT_SCANNED');
  assert.deepEqual(await store.validateObject(u), {
    objectKey: 'validated/fixture',
    objectVersion: 'v2',
    stagingVersion: 'v1',
    scanState: 'NOT_SCANNED',
  });
  assert.equal(calls[1].input.ServerSideEncryption, 'AES256');
  const spoofed = Buffer.from('MZ' + 'x'.repeat(bytes.length - 2));
  const rejected = harness([body(spoofed)], async () => {}, 'NOT_SCANNED');
  await assert.rejects(
    rejected.store.validateObject({
      ...u,
      checksum: createHash('sha256').update(spoofed).digest('hex'),
    }),
    /FILE_SIGNATURE_MISMATCH/,
  );
  assert.equal(rejected.calls.length, 1);
});
test('conditional promotion retries reuse only matching bytes; scanner rejection never writes', async () => {
  const replay = harness([body(), error(412), body(bytes, 'old')]);
  assert.equal((await replay.store.validateObject(u)).objectVersion, 'old');
  const unsafe = harness([body(), error(412), body(Buffer.alloc(bytes.length))]);
  await assert.rejects(unsafe.store.validateObject(u), /FILE_CHECKSUM_MISMATCH/);
  const rejected = harness([body()], async () => {
    throw Error('FILE_REJECTED');
  });
  await assert.rejects(rejected.store.validateObject(u), /FILE_REJECTED/);
  assert.equal(rejected.calls.length, 1);
  const missing = harness([Object.assign(new Error('fixture'), { name: 'NoSuchKey' })]);
  await assert.rejects(missing.store.validateObject(u), /UPLOAD_NOT_RECEIVED/);
  const unversioned = harness([body(bytes, 'null')]);
  await assert.rejects(unversioned.store.validateObject(u), /FILE_SIZE_MISMATCH/);
  const wrong = harness([{ ...body(), ContentLength: bytes.length + 1 }]);
  await assert.rejects(wrong.store.validateObject(u), /FILE_SIZE_MISMATCH/);
  const truncated = harness([{ ...body(Buffer.alloc(1)), ContentLength: bytes.length }]);
  await assert.rejects(truncated.store.validateObject(u), /FILE_SIZE_MISMATCH/);
  const overflow = harness([
    { ...body(Buffer.alloc(bytes.length + 1)), ContentLength: bytes.length },
  ]);
  await assert.rejects(overflow.store.validateObject(u), /FILE_SIZE_MISMATCH/);
  const notFound = harness([error(404)]);
  assert.equal(
    await notFound.store.exists({ ...u, objectKey: 'validated/fixture', objectVersion: 'v1' }),
    false,
  );
});
test('version cleanup follows continuation markers and never deletes neighboring keys', async () => {
  const key = u.stagingKey;
  const h = harness([
    {
      Versions: [
        { Key: key, VersionId: '1' },
        { Key: key + '-neighbor', VersionId: '2' },
      ],
      IsTruncated: true,
      NextKeyMarker: key,
      NextVersionIdMarker: '1',
    },
    {},
    { DeleteMarkers: [{ Key: key, VersionId: '3' }], IsTruncated: false },
    {},
  ]);
  await h.store.removeUploadVersions(key);
  assert.deepEqual(
    h.calls.filter((c) => c.command === 'DeleteObjectCommand').map((c) => c.input.VersionId),
    ['1', '3'],
  );
  assert.equal(h.calls[2].input.VersionIdMarker, '1');
  await assert.rejects(h.store.removeVersion(key, 'null'), /VAULT_OBJECT_REFERENCE_INVALID/);
  await assert.rejects(
    h.store.removeUploadVersions('outside/key'),
    /VAULT_OBJECT_REFERENCE_INVALID/,
  );
  await assert.rejects(
    harness([{ IsTruncated: true }]).store.removeUploadVersions(key),
    /VAULT_CLEANUP_INCOMPLETE/,
  );
});

test('scanner protocol rejects non-clean replies and connection loss', async () => {
  const previous = process.env.VAULT_CLAMD_PORT;
  for (const [reply, expected] of [
    ['stream: OK\0', null],
    ['stream: Test FOUND\0', /FILE_REJECTED/],
    ['stream: unexpected\0', /FILE_SCANNER_UNAVAILABLE/],
    [null, /FILE_SCANNER_UNAVAILABLE/],
  ]) {
    const server = createServer((socket) => {
      socket.on('error', () => {});
      socket.once('data', () => (reply === null ? socket.destroy() : socket.end(reply)));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      process.env.VAULT_CLAMD_PORT = String(server.address().port);
      if (expected) await assert.rejects(scan(bytes), expected);
      else await scan(bytes);
    } finally {
      await new Promise((resolve) => server.close(resolve));
      if (previous === undefined) delete process.env.VAULT_CLAMD_PORT;
      else process.env.VAULT_CLAMD_PORT = previous;
    }
  }
});

test('content rejects a storage response with a different object version', async () => {
  const { store } = harness([body(bytes, 'unexpected')]);
  await assert.rejects(
    store.content({ ...u, objectKey: 'validated/fixture', objectVersion: 'expected' }),
    /VAULT_OBJECT_REFERENCE_INVALID/,
  );
});
