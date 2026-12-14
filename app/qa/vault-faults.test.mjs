import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { scan } from '../server/vault-storage.mts';
import mongoose from 'mongoose';
import { qaDatabase, fixture } from './fixtures.mjs';
import { proxyClient } from './fault-proxy.mjs';
import { png, api, success, begin, upload, validate, commit } from './vault-http-fixtures.mjs';

const proxy = proxyClient(
  process.env.QA_PROXY_ENDPOINT,
  process.env.QA_PROXY_TOKEN,
  process.env.CARE_CIRCLE_QA_RUN,
);
let db;
before(async () => {
  db = await qaDatabase();
  await proxy.ready();
});
after(async () => {
  try {
    await proxy.enabled('storage', true);
    await proxy.enabled('scanner', true);
  } finally {
    await mongoose.disconnect();
  }
});

async function pending(f, u) {
  const row = await db.collection('upload_sessions').findOne({
    _id: new mongoose.Types.ObjectId(u.id),
    groupId: f.group,
  });
  assert.equal(row.state, 'PENDING');
  assert.equal(row.version, u.version);
  assert.equal(await db.collection('medical_documents').countDocuments({ groupId: f.group }), 0);
}

test('storage disconnection fails closed and the same validation request can recover', async () => {
  const f = await fixture(db);
  const { admin } = f.actors;
  const u = success(await begin(f, admin), 201, 'Upload');
  await upload(u);
  const key = randomUUID();
  await proxy.enabled('storage', false);
  try {
    const result = await validate(u, admin, key);
    assert.equal(result.status, 503);
    assert.equal(result.data.error.code, 'DEPENDENCY_UNAVAILABLE');
    await pending(f, u);
    assert.equal((await commit(f, u, admin)).status, 409);
  } finally {
    await proxy.enabled('storage', true);
  }
  const validated = success(await validate(u, admin, key), 202, 'Upload');
  const doc = success(await commit(f, validated, admin), 201, 'Document');
  assert.deepEqual((await api('/documents/' + doc.id + '/content', admin)).data, png);
});

test('scanner disconnection fails closed without promotion and recovers on retry', async () => {
  const f = await fixture(db);
  const { admin } = f.actors;
  const u = success(await begin(f, admin), 201, 'Upload');
  await upload(u);
  const key = randomUUID();
  await proxy.enabled('scanner', false);
  try {
    const result = await validate(u, admin, key);
    assert.equal(result.status, 503);
    assert.equal(result.data.error.code, 'FILE_SCANNER_UNAVAILABLE');
    await pending(f, u);
  } finally {
    await proxy.enabled('scanner', true);
  }
  const validated = success(await validate(u, admin, key), 202, 'Upload');
  assert.equal(validated.state, 'VALIDATED');
  const doc = success(await commit(f, validated, admin), 201, 'Document');
  const path = '/documents/' + doc.id + '/content';
  await proxy.enabled('storage', false);
  try {
    const result = await api(path, admin);
    assert.equal(result.status, 503);
    assert.equal(result.data.error.code, 'DEPENDENCY_UNAVAILABLE');
  } finally {
    await proxy.enabled('storage', true);
  }
  assert.deepEqual((await api(path, admin)).data, png);
});

test('scanner latency preserves correct validation and content', async () => {
  const f = await fixture(db);
  const { admin } = f.actors;
  const u = success(await begin(f, admin), 201, 'Upload');
  await upload(u);
  const validated = await proxy.withToxic('scanner', 'latency', 300, async () => {
    const start = performance.now();
    const result = success(await validate(u, admin), 202, 'Upload');
    assert.ok(performance.now() - start >= 250, 'Expected the injected scanner delay');
    return result;
  });
  const doc = success(await commit(f, validated, admin), 201, 'Document');
  assert.deepEqual((await api('/documents/' + doc.id + '/content', admin)).data, png);
});

test('scanner timeout toxic fails closed and recovers', async () => {
  const f = await fixture(db);
  const { admin } = f.actors;
  const u = success(await begin(f, admin), 201, 'Upload');
  await upload(u);
  const key = randomUUID();
  await proxy.withToxic('scanner', 'timeout', 0, async () => {
    const result = await validate(u, admin, key);
    assert.equal(result.status, 503);
    assert.equal(result.data.error.code, 'FILE_SCANNER_UNAVAILABLE');
    await pending(f, u);
  });
  const validated = success(await validate(u, admin, key), 202, 'Upload');
  const doc = success(await commit(f, validated, admin), 201, 'Document');
  assert.deepEqual((await api('/documents/' + doc.id + '/content', admin)).data, png);
});

test('silent TCP peer exercises the real scanner deadline and connection cleanup', async () => {
  const originalPort = process.env.VAULT_CLAMD_PORT;
  const sockets = new Set();
  let received = 0;
  const listener = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    socket.on('data', (bytes) => {
      received += bytes.length;
    });
  });
  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });
  try {
    process.env.VAULT_CLAMD_PORT = String(listener.address().port);
    const start = performance.now();
    await assert.rejects(scan(png), /FILE_SCANNER_UNAVAILABLE/);
    const elapsed = performance.now() - start;
    assert.ok(received > png.length, 'Scanner must actually send the request');
    assert.ok(elapsed >= 59000, 'Expected the actual 60-second scanner deadline');
    assert.ok(elapsed < 70000, 'Scanner exceeded its bounded deadline');
    console.log('SCANNER_DEADLINE_MS ' + Math.round(elapsed));
  } finally {
    process.env.VAULT_CLAMD_PORT = originalPort;
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => listener.close(resolve));
  }
  await scan(png);
});

test('QA-NET-03 simultaneous storage and scanner outages fail closed and recover in stages', async () => {
  const f = await fixture(db),
    { admin } = f.actors;
  const u = success(await begin(f, admin), 201, 'Upload');
  await upload(u);
  const key = randomUUID();
  await proxy.enabled('storage', false);
  try {
    await proxy.enabled('scanner', false);
    const both = await validate(u, admin, key);
    assert.equal(both.status, 503);
    assert.equal(both.data.error.code, 'DEPENDENCY_UNAVAILABLE');
    await pending(f, u);
    await proxy.enabled('storage', true);
    const scannerOnly = await validate(u, admin, key);
    assert.equal(scannerOnly.status, 503);
    assert.equal(scannerOnly.data.error.code, 'FILE_SCANNER_UNAVAILABLE');
    await pending(f, u);
  } finally {
    await Promise.all([proxy.enabled('storage', true), proxy.enabled('scanner', true)]);
  }
  const validated = success(await validate(u, admin, key), 202, 'Upload');
  const doc = success(await commit(f, validated, admin), 201, 'Document');
  assert.deepEqual((await api('/documents/' + doc.id + '/content', admin)).data, png);
  assert.equal(await db.collection('medical_documents').countDocuments({ groupId: f.group }), 1);
});
