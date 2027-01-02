import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { randomUUID, createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import mongoose from 'mongoose';
import { databaseConfig, qaVaultConfig } from '../server/config.mts';
import { connect } from '../server/db.mts';
import { fixture } from './fixtures.mjs';
import { assertUploadUrl } from './infrastructure.mjs';

const config = qaVaultConfig();
databaseConfig();
assert.equal(process.env.QA_INFRA_MODE, 'real');
assert.ok(config && !config.endpoint);
const run = process.env.CARE_CIRCLE_QA_RUN;
const report = process.env.QA_REPORT_DIR;
assert.ok(report);
const socket = createServer();
await new Promise((resolve, reject) => {
  socket.once('error', reject);
  socket.listen(0, '127.0.0.1', resolve);
});
const port = socket.address().port;
await new Promise((resolve) => socket.close(resolve));
const url = 'http://127.0.0.1:' + port;
process.env.CARE_CIRCLE_STAGE = 'synthetic-atlas';
process.env.VAULT_ENABLED = 'true';
delete process.env.QA_VAULT_HTTP;
const db = await connect();
assert.equal(db.databaseName, 'carecircle_synthetic');
const accounts = [];
const path = join(report, 'manual-credentials.json');
const save = () =>
  writeFileSync(path, JSON.stringify({ run, database: db.databaseName, accounts }, null, 2), {
    mode: 0o600,
  });
let server;
async function call(path, body, token, version, method = 'POST') {
  const response = await fetch(url + '/api/v2' + path, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(75000),
    headers: {
      Origin: url,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(version ? { 'If-Match': '"' + version + '"' } : {}),
      'Idempotency-Key': randomUUID(),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  assert.ok(response.ok, 'Manual fixture API returned ' + response.status);
  return response.headers.get('content-type')?.includes('application/json')
    ? response.json()
    : Buffer.from(await response.arrayBuffer());
}
try {
  for (const name of ['users', 'care_groups'])
    assert.equal(await db.collection(name).countDocuments({ synthetic: { $ne: true } }), 0);
  server = spawn(process.execPath, ['server/index.mjs'], {
    env: { ...process.env, PORT: String(port) },
    stdio: 'ignore',
  });
  server.on('error', () => {});
  let ready = false;
  for (let i = 0; i < 90; i++) {
    try {
      const response = await fetch(url + '/health/live', { signal: AbortSignal.timeout(1000) });
      if (response.ok && (await response.json()).stage === 'synthetic-atlas') {
        ready = true;
        break;
      }
    } catch {
      // Wait for the actual API to initialize Atlas.
    }
    await delay(1000);
  }
  assert.ok(ready, 'Manual verification API unavailable');
  for (let i = 0; i < 2; i++) {
    const f = await fixture(db);
    await db
      .collection('care_groups')
      .updateOne(
        { _id: f.group },
        { $set: { name: 'Manual QA ' + run.slice(0, 8) + ' circle ' + (i + 1) } },
      );
    const entry = {
      groupId: String(f.group),
      users: Object.entries(f.actors).map(([role, a]) => ({
        role,
        email: a.email,
        password: a.password,
        userId: String(a.userId),
      })),
      documents: [],
    };
    accounts.push(entry);
    save();
    let adminToken;
    for (const user of entry.users) {
      const auth = await call('/auth/login', { identifier: user.email, password: user.password });
      assert.ok(auth.accessToken);
      await call('/groups', undefined, auth.accessToken, undefined, 'GET');
      if (user.role === 'admin') adminToken = auth.accessToken;
    }
    const bytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOs7lnAwMDAwMDAxAADAB3VAau5NBHJAAAAAElFTkSuQmCC',
      'base64',
    );
    const prefix = '/groups/' + f.group + '/documents';
    const upload = await call(
      prefix + '/presign-upload',
      {
        fileName: 'synthetic.png',
        mimeType: 'image/png',
        sizeBytes: bytes.length,
        checksum: createHash('sha256').update(bytes).digest('hex'),
      },
      adminToken,
    );
    const destination = new URL(upload.uploadUrl);
    assertUploadUrl(destination, config);
    const form = new FormData();
    for (const [key, value] of Object.entries(upload.formFields)) form.append(key, value);
    form.append('file', new Blob([bytes], { type: 'image/png' }), 'synthetic.png');
    const result = await fetch(destination, {
      method: 'POST',
      body: form,
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
    assert.ok(result.ok, 'AWS upload failed');
    const uploadPath = '/upload-sessions/' + upload.id + '/validate';
    const validated = await call(uploadPath, undefined, adminToken, upload.version);
    const doc = await call(
      prefix,
      {
        uploadId: validated.id,
        title: 'Manual QA synthetic image',
        category: 'OTHER',
        documentDate: new Date().toISOString().slice(0, 10),
        sharedWithCaregivers: true,
      },
      adminToken,
    );
    const contentPath = '/documents/' + doc.id + '/content';
    const downloaded = await call(contentPath, undefined, adminToken, undefined, 'GET');
    assert.deepEqual(downloaded, bytes);
    const docs = db.collection('medical_documents');
    const row = await docs.findOne({ _id: new mongoose.Types.ObjectId(doc.id) });
    assert.ok(row?.objectVersion);
    entry.documents.push({ id: doc.id, key: row.objectKey, version: row.objectVersion });
    save();
  }
  console.log('Manual QA accounts verified through real login and S3 upload/download.');
} finally {
  server?.kill();
  await mongoose.disconnect();
}
