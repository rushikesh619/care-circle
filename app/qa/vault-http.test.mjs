import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { S3Client, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { output } from '../server/contracts.mts';
import { qaDatabase, fixture, baseUrl } from './fixtures.mjs';
import { qaVaultConfig } from '../server/config.mts';

const config = qaVaultConfig();
if (!config) throw new Error('Run the vault HTTP suite only through qa:full.');
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOs7lnAwMDAwMDAxAADAB3VAau5NBHJAAAAAElFTkSuQmCC',
  'base64',
);
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
let db;
before(async () => {
  db = await qaDatabase();
});
after(async () => {
  await mongoose.disconnect();
});
async function api(path, actor, { method = 'GET', body, version, key = randomUUID() } = {}) {
  const response = await fetch(baseUrl() + '/api/v2' + path, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(75000),
    headers: {
      Origin: baseUrl(),
      Authorization: 'Bearer ' + actor.token,
      ...(method !== 'GET' ? { 'Idempotency-Key': key } : {}),
      ...(version ? { 'If-Match': '"' + version + '"' } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = response.headers.get('content-type')?.includes('application/json')
    ? await response.json()
    : Buffer.from(await response.arrayBuffer());
  if (response.status >= 400) output('Error', data);
  return { status: response.status, data, headers: response.headers };
}
function success(r, status, schema) {
  assert.equal(r.status, status);
  return output(schema, r.data);
}
const prefix = (f) => '/groups/' + f.group + '/documents';
const uploadBody = (bytes = png) => ({
  fileName: 'synthetic.png',
  mimeType: 'image/png',
  sizeBytes: bytes.length,
  checksum: digest(bytes),
});
const begin = (f, actor, body = uploadBody(), key = randomUUID()) =>
  api(prefix(f) + '/presign-upload', actor, { method: 'POST', body, key });
async function upload(u, bytes = png) {
  const url = new URL(u.uploadUrl);
  assert.equal(url.origin, config.endpoint);
  assert.equal(url.pathname.replace(/\/$/, ''), '/' + config.bucket);
  const form = new FormData();
  for (const [key, value] of Object.entries(u.formFields)) form.append(key, value);
  form.append('file', new Blob([bytes], { type: 'image/png' }), 'synthetic.png');
  const response = await fetch(url, {
    method: 'POST',
    body: form,
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  assert.ok(response.ok, 'Storage POST returned ' + response.status);
}
const validate = (u, actor, key = randomUUID()) =>
  api('/upload-sessions/' + u.id + '/validate', actor, { method: 'POST', version: u.version, key });
const metadata = (u) => ({
  uploadId: u.id,
  title: 'Synthetic image',
  category: 'OTHER',
  documentDate: '2026-01-01',
  sharedWithCaregivers: false,
});
const commit = (f, u, actor, key = randomUUID()) =>
  api(prefix(f), actor, { method: 'POST', body: metadata(u), key });
const share = (path, actor, version, value) =>
  api(path + '/sharing', actor, {
    method: 'PATCH',
    version,
    body: { sharedWithCaregivers: value },
  });

test('HTTP vault upload, scan, replay, private sharing and archive/restore', async () => {
  const f = await fixture(db);
  const { admin, caregiver, family, outsider } = f.actors;
  const status = await api('/groups/' + f.group + '/vault-status', admin);
  assert.equal(status.status, 200);
  assert.equal(status.data.enabled, true);
  const startKey = randomUUID();
  const u = success(await begin(f, admin, uploadBody(), startKey), 201, 'Upload');
  assert.equal(success(await begin(f, admin, uploadBody(), startKey), 201, 'Upload').id, u.id);
  assert.equal((await commit(f, u, admin)).status, 409);
  assert.equal((await validate(u, caregiver)).status, 404);
  await upload(u);
  const validationKey = randomUUID();
  const validated = success(await validate(u, admin, validationKey), 202, 'Upload');
  assert.equal(validated.state, 'VALIDATED');
  assert.equal(
    success(await validate(u, admin, validationKey), 202, 'Upload').version,
    validated.version,
  );
  const key = randomUUID();
  const d = success(await commit(f, validated, admin, key), 201, 'Document');
  assert.equal(success(await commit(f, validated, admin, key), 201, 'Document').id, d.id);
  assert.equal(await db.collection('medical_documents').countDocuments({ groupId: f.group }), 1);
  const path = '/documents/' + d.id;
  const read = await api(path + '/content', admin);
  assert.equal(read.status, 200);
  assert.deepEqual(read.data, png);
  assert.equal(read.headers.get('cache-control'), 'no-store');
  assert.match(read.headers.get('content-disposition'), /^attachment/);
  assert.equal((await api(path + '/content', caregiver)).status, 404);
  assert.equal((await api(path + '/content', outsider)).status, 403);
  assert.equal((await api(prefix(f), caregiver)).data.items.length, 0);
  assert.equal((await share(path, family, d.version, true)).status, 404);
  const shared = success(await share(path, admin, d.version, true), 200, 'Document');
  assert.equal((await api(path + '/content', caregiver)).status, 200);
  assert.equal((await share(path, admin, d.version, false)).status, 409);
  const archived = success(
    await api(path, admin, { method: 'DELETE', version: shared.version }),
    200,
    'Document',
  );
  assert.equal(archived.isArchived, true);
  assert.equal((await api(path + '/content', admin)).status, 404);
  assert.equal((await api(prefix(f) + '?archived=true', admin)).data.items.length, 1);
  const restored = success(
    await api(path + '/restore', admin, { method: 'POST', version: archived.version }),
    200,
    'Document',
  );
  assert.equal(restored.isArchived, false);
  assert.deepEqual((await api(path + '/content', admin)).data, png);
  await db
    .collection('group_memberships')
    .updateOne({ groupId: f.group, userId: caregiver.userId }, { $set: { removedAt: new Date() } });
  assert.equal((await api(path + '/content', caregiver)).status, 403);
  assert.ok(
    (await db.collection('audit_logs').countDocuments({
      groupId: f.group,
      action: 'DOCUMENT_CONTENT_VIEWED',
    })) >= 3,
  );
});

test('HTTP vault rejects invalid inputs, expired uploads and stale task assignment', async () => {
  const f = await fixture(db);
  const { admin, caregiver, outsider } = f.actors;
  assert.equal((await begin(f, outsider)).status, 403);
  assert.equal((await begin(f, caregiver)).status, 403);
  assert.equal((await begin(f, admin, { ...uploadBody(), sizeBytes: 15728641 })).status, 400);
  assert.equal((await begin(f, admin, { ...uploadBody(), mimeType: 'text/html' })).status, 400);
  const u = success(await begin(f, admin), 201, 'Upload');
  assert.equal((await validate(u, admin)).status, 409);
  await db
    .collection('upload_sessions')
    .updateOne(
      { groupId: f.group, uploadedBy: admin.userId },
      { $set: { expiresAt: new Date(0) } },
    );
  assert.equal((await validate(u, admin)).status, 410);
  const linked = success(
    await begin(f, caregiver, {
      ...uploadBody(),
      linkedTaskId: String(f.task),
      assignmentVersion: 1,
    }),
    201,
    'Upload',
  );
  await upload(linked);
  await db.collection('tasks').updateOne({ _id: f.task }, { $inc: { assignmentVersion: 1 } });
  assert.equal((await validate(linked, caregiver)).status, 403);
  assert.equal(await db.collection('medical_documents').countDocuments({ groupId: f.group }), 0);
});

test('HTTP vault checksum failure leaves upload uncommitted and no document', async () => {
  const f = await fixture(db);
  const { admin } = f.actors;
  const u = success(await begin(f, admin), 201, 'Upload');
  const changed = Buffer.from(png);
  changed[20] ^= 1;
  await upload(u, changed);
  const result = await validate(u, admin);
  assert.equal(result.status, 422);
  assert.equal(result.data.error.code, 'FILE_CHECKSUM_MISMATCH');
  assert.equal((await commit(f, u, admin)).status, 409);
  assert.equal(await db.collection('medical_documents').countDocuments({ groupId: f.group }), 0);
});

test('competing commits persist once and missing versions cannot restore', async () => {
  const f = await fixture(db);
  const { admin } = f.actors;
  const u = success(await begin(f, admin), 201, 'Upload');
  await upload(u);
  const validated = success(await validate(u, admin), 202, 'Upload');
  const results = await Promise.all([commit(f, validated, admin), commit(f, validated, admin)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  const d = success(
    results.find((r) => r.status === 201),
    201,
    'Document',
  );
  const rows = await db.collection('medical_documents').find({ groupId: f.group }).toArray();
  assert.equal(rows.length, 1);
  assert.equal(String(rows[0]._id), d.id);
  const events = await db.collection('outbox_events').countDocuments({ aggregateId: rows[0]._id });
  assert.equal(events, 1);
  const path = '/documents/' + d.id;
  const archived = success(
    await api(path, admin, { method: 'DELETE', version: d.version }),
    200,
    'Document',
  );
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: true,
    credentials: { accessKeyId: 'qa-only', secretAccessKey: 'fictional-local-only' },
    maxAttempts: 1,
  });
  try {
    await client.send(
      new DeleteObjectCommand({
        Bucket: config.bucket,
        Key: rows[0].objectKey,
        VersionId: rows[0].objectVersion,
      }),
      { abortSignal: AbortSignal.timeout(15000) },
    );
  } finally {
    client.destroy();
  }
  const failed = await api(path + '/restore', admin, {
    method: 'POST',
    version: archived.version,
  });
  assert.equal(failed.status, 410);
  const current = await db.collection('medical_documents').findOne({ _id: rows[0]._id });
  assert.equal(current.version, archived.version);
  assert.equal(current.isArchived, true);
});
