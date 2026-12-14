import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import {
  S3Client,
  GetObjectCommand,
  CreateBucketCommand,
  PutBucketVersioningCommand,
  GetBucketVersioningCommand,
  PutPublicAccessBlockCommand,
  PutObjectCommand,
  ListObjectVersionsCommand,
} from '@aws-sdk/client-s3';
import { createObjectStore } from '../server/vault-object-store.mts';
import { scan, storage } from '../server/vault-storage.mts';
import { qaVaultConfig } from '../server/config.mts';
import { qaS3Client, isReal } from './infrastructure.mjs';

const run = process.env.CARE_CIRCLE_QA_RUN;
const real = isReal();
const endpoint = process.env.QA_S3_ENDPOINT;
const scannerPort = process.env.VAULT_CLAMD_PORT;
if (
  process.env.NODE_ENV !== 'test' ||
  process.env.CARE_CIRCLE_STAGE !== 'synthetic-qa' ||
  !/^[a-f0-9]{32}$/.test(run ?? '') ||
  (!real && !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(endpoint ?? '')) ||
  !/^[1-9][0-9]{0,4}$/.test(scannerPort ?? '') ||
  (!real && Number(new URL(endpoint).port) > 65535) ||
  Number(scannerPort) > 65535 ||
  process.env.VAULT_ENABLED !== 'false'
)
  throw new Error('Vault integration requires the disposable QA environment.');

const config = real
  ? qaVaultConfig()
  : { endpoint, bucket: 'carecircle-qa-' + run, region: 'us-east-1' };
const Bucket = config.bucket;
const client = qaS3Client(config);
const store = createObjectStore(Bucket, async () => client, scan);
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOs7lnAwMDAwMDAxAADAB3VAau5NBHJAAAAAElFTkSuQmCC',
  'base64',
);
// Standard harmless EICAR antivirus test string, constructed at runtime.
const eicar = Buffer.from(
  'X5O!P%@AP[4' + '\\' + 'PZX54(P^)7CC)7}' + '$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
);
const descriptor = (bytes = png) => ({
  _id: randomUUID(),
  stagingKey: 'staging/' + randomUUID(),
  expiresAt: new Date(Date.now() + 300000),
  mimeType: 'image/png',
  sizeBytes: bytes.length,
  checksum: createHash('sha256').update(bytes).digest('hex'),
});
async function put(key, bytes) {
  return client.send(
    new PutObjectCommand({
      Bucket,
      Key: key,
      Body: bytes,
      ContentLength: bytes.length,
      ContentType: 'image/png',
      ChecksumSHA256: createHash('sha256').update(bytes).digest('base64'),
      ServerSideEncryption: 'AES256',
    }),
    { abortSignal: AbortSignal.timeout(15000) },
  );
}
const versions = (key) =>
  client.send(new ListObjectVersionsCommand({ Bucket, Prefix: key }), {
    abortSignal: AbortSignal.timeout(15000),
  });
before(async () => {
  if (real) {
    await storage();
    return;
  }
  await client.send(new CreateBucketCommand({ Bucket }), {
    abortSignal: AbortSignal.timeout(15000),
  });
  await client.send(
    new PutBucketVersioningCommand({
      Bucket,
      VersioningConfiguration: { Status: 'Enabled' },
    }),
    { abortSignal: AbortSignal.timeout(15000) },
  );
  const result = await client.send(new GetBucketVersioningCommand({ Bucket }));
  assert.equal(result.Status, 'Enabled');
  await client.send(
    new PutPublicAccessBlockCommand({
      Bucket,
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        IgnorePublicAcls: true,
        BlockPublicPolicy: true,
        RestrictPublicBuckets: true,
      },
    }),
    { abortSignal: AbortSignal.timeout(15000) },
  );
});
after(() => client.destroy());

test('actual ClamAV accepts clean PNG and rejects the harmless EICAR test file', async () => {
  await scan(png);
  await assert.rejects(scan(eicar), /FILE_REJECTED/);
});

test('versioned S3 staging, actual scan, promotion, retry and exact immutable retrieval', async () => {
  const u = descriptor();
  const staged = await put(u.stagingKey, png);
  const result = await store.validateObject(u);
  assert.equal(result.scanState, 'CLEAN');
  assert.equal(result.stagingVersion, staged.VersionId);
  const d = { ...u, ...result };
  assert.equal(await store.exists(d), true);
  assert.deepEqual(await store.content(d), png);
  const retry = await store.validateObject(u);
  assert.equal(retry.objectVersion, result.objectVersion);
  const changed = Buffer.from(png);
  changed[20] ^= 1;
  const newer = await put(result.objectKey, changed);
  assert.notEqual(newer.VersionId, result.objectVersion);
  assert.deepEqual(await store.content(d), png);
  await store.removeVersion(result.objectKey, result.objectVersion);
  const remaining = (await versions(result.objectKey)).Versions ?? [];
  assert.ok(!remaining.some((row) => row.VersionId === result.objectVersion));
  assert.ok(remaining.some((row) => row.VersionId === newer.VersionId));
  assert.equal(await store.exists(d), false);
  await assert.rejects(store.content(d), (error) => error?.$metadata?.httpStatusCode === 404);
  assert.deepEqual(
    await store.content({
      ...descriptor(changed),
      objectKey: result.objectKey,
      objectVersion: newer.VersionId,
    }),
    changed,
  );
});

test('storage rejects missing, wrong length, checksum and signature without promotion', async () => {
  const missing = descriptor();
  await assert.rejects(store.validateObject(missing), /UPLOAD_NOT_RECEIVED/);
  const u = descriptor();
  await put(u.stagingKey, png);
  await assert.rejects(
    store.validateObject({ ...u, sizeBytes: u.sizeBytes + 1 }),
    /FILE_SIZE_MISMATCH/,
  );
  await assert.rejects(
    store.validateObject({ ...u, checksum: '0'.repeat(64) }),
    /FILE_CHECKSUM_MISMATCH/,
  );
  await assert.rejects(
    store.validateObject({ ...u, mimeType: 'application/pdf' }),
    /FILE_SIGNATURE_MISMATCH/,
  );
  assert.equal((await versions('validated/' + u._id)).Versions?.length ?? 0, 0);
});

test('malware verdict prevents promotion through the storage pipeline', async () => {
  // The exact EICAR case above verifies the real daemon; deterministic rejection here
  // verifies that any scanner rejection prevents promotion without assuming embedded detection.
  const u = descriptor();
  await put(u.stagingKey, png);
  const rejecting = createObjectStore(
    Bucket,
    async () => client,
    async () => {
      throw new Error('FILE_REJECTED');
    },
  );
  await assert.rejects(rejecting.validateObject(u), /FILE_REJECTED/);
  assert.equal((await versions('validated/' + u._id)).Versions?.length ?? 0, 0);
});

test('malformed scanner response fail closed before promotion', async () => {
  const u = descriptor();
  await put(u.stagingKey, png);
  const fake = createServer((socket) => {
    socket.on('error', () => {});
    socket.on('data', () => socket.end('unexpected reply\0'));
  });
  await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
  try {
    process.env.VAULT_CLAMD_PORT = String(fake.address().port);
    await assert.rejects(store.validateObject(u), /FILE_SCANNER_UNAVAILABLE/);
  } finally {
    await new Promise((resolve) => fake.close(resolve));
    process.env.VAULT_CLAMD_PORT = scannerPort;
  }
  assert.equal((await versions('validated/' + u._id)).Versions?.length ?? 0, 0);
});

test('cleanup deletes all versions only for the exact object key', async () => {
  const key = 'staging/' + randomUUID();
  const neighbor = key + '-neighbor';
  await put(key, png);
  await put(key, png);
  await put(neighbor, png);
  await store.removeUploadVersions(key);
  const remaining = (await versions(key)).Versions ?? [];
  assert.equal(remaining.filter((row) => row.Key === key).length, 0);
  assert.equal(remaining.filter((row) => row.Key === neighbor).length, 1);
  await assert.rejects(
    store.removeUploadVersions('unscoped/path'),
    /VAULT_OBJECT_REFERENCE_INVALID/,
  );
});

test(
  'real AWS rejects invalid credentials and valid access remains available',
  { skip: !real },
  async () => {
    const u = descriptor();
    const staged = await put(u.stagingKey, png);
    const denied = new S3Client({
      region: config.region,
      credentials: { accessKeyId: 'invalid-qa-identity', secretAccessKey: 'invalid-qa-secret' },
      maxAttempts: 1,
    });
    const request = { Bucket, Key: u.stagingKey, VersionId: staged.VersionId };
    try {
      await assert.rejects(
        denied.send(new GetObjectCommand(request), { abortSignal: AbortSignal.timeout(15000) }),
        (error) => error?.$metadata?.httpStatusCode === 403,
      );
      const result = await client.send(new GetObjectCommand(request), {
        abortSignal: AbortSignal.timeout(15000),
      });
      assert.deepEqual(Buffer.from(await result.Body.transformToByteArray()), png);
    } finally {
      denied.destroy();
    }
  },
);
