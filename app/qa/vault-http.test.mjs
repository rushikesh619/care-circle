import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import {
  S3Client,
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { qaDatabase, fixture } from './fixtures.mjs';
import {
  config,
  png,
  api,
  success,
  prefix,
  uploadBody,
  begin,
  upload,
  validate,
  commit,
  share,
} from './vault-http-fixtures.mjs';

let db;
before(async () => {
  db = await qaDatabase();
});
after(async () => {
  await mongoose.disconnect();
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

test('late outbox write failure rolls back the complete document commit and allows retry', async () => {
  const f = await fixture(db);
  const { admin } = f.actors;
  const u = success(await begin(f, admin), 201, 'Upload');
  await upload(u);
  const validated = success(await validate(u, admin), 202, 'Upload');
  const key = randomUUID();
  const info = await db.listCollections({ name: 'outbox_events' }).next();
  assert.ok(info);
  assert.equal(db.databaseName, 'carecircle_qa_' + process.env.CARE_CIRCLE_QA_RUN);
  const previous = info.options ?? {};
  // A real MongoDB write rejection after document, upload, timeline and audit writes.
  // It affects only this synthetic group and is restored before any other suite.
  await db.command({
    collMod: 'outbox_events',
    validator: { groupId: { $ne: f.group } },
    validationAction: 'error',
    validationLevel: 'strict',
  });
  try {
    const failed = await commit(f, validated, admin, key);
    assert.equal(failed.status, 503);
    const uploads = db.collection('upload_sessions');
    const row = await uploads.findOne({ _id: new mongoose.Types.ObjectId(u.id) });
    assert.equal(row.state, 'VALIDATED');
    assert.equal(row.version, validated.version);
    for (const collection of [
      'medical_documents',
      'timeline_entries',
      'audit_logs',
      'outbox_events',
    ])
      assert.equal(await db.collection(collection).countDocuments({ groupId: f.group }), 0);
    const records = db.collection('idempotency_records');
    assert.equal(await records.countDocuments({ groupId: f.group, key }), 0);
  } finally {
    await db.command({
      collMod: 'outbox_events',
      validator: previous.validator ?? {},
      validationAction: previous.validationAction ?? 'error',
      validationLevel: previous.validationLevel ?? 'strict',
    });
  }
  const doc = success(await commit(f, validated, admin, key), 201, 'Document');
  assert.equal(success(await commit(f, validated, admin, key), 201, 'Document').id, doc.id);
  assert.equal(await db.collection('medical_documents').countDocuments({ groupId: f.group }), 1);
  assert.equal(await db.collection('outbox_events').countDocuments({ groupId: f.group }), 1);
});

test('QA-DR-S3-01 backup and restore exact immutable object bytes into a separate key', async () => {
  const f = await fixture(db),
    { admin } = f.actors;
  const u = success(await begin(f, admin), 201, 'Upload');
  await upload(u);
  const validated = success(await validate(u, admin), 202, 'Upload');
  const d = success(await commit(f, validated, admin), 201, 'Document');
  const row = await db
    .collection('medical_documents')
    .findOne({ _id: new mongoose.Types.ObjectId(d.id) });
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: true,
    credentials: { accessKeyId: 'qa-only', secretAccessKey: 'fictional-local-only' },
    maxAttempts: 1,
  });
  const backupKey = 'qa-recovery/' + randomUUID(),
    restoreKey = 'qa-recovery/' + randomUUID();
  const versions = [];
  try {
    const get = async (Key, VersionId) =>
      Buffer.from(
        await (
          await client.send(new GetObjectCommand({ Bucket: config.bucket, Key, VersionId }))
        ).Body.transformToByteArray(),
      );
    const put = async (Key, Body) => {
      const result = await client.send(
        new PutObjectCommand({ Bucket: config.bucket, Key, Body, ContentType: 'image/png' }),
      );
      assert.ok(result.VersionId);
      versions.push({ Key, VersionId: result.VersionId });
      return result.VersionId;
    };
    const original = await get(row.objectKey, row.objectVersion);
    assert.deepEqual(original, png);
    const backup = await put(backupKey, original);
    const restored = await put(restoreKey, await get(backupKey, backup));
    assert.deepEqual(await get(restoreKey, restored), original);
    assert.deepEqual((await api('/documents/' + d.id + '/content', admin)).data, original);
  } finally {
    try {
      for (const version of versions)
        await client.send(new DeleteObjectCommand({ Bucket: config.bucket, ...version }));
    } finally {
      client.destroy();
    }
  }
});

test('QA-VAULT-07 private document metadata, timeline visibility and cross-group upload isolation', async () => {
  const f = await fixture(db),
    other = await fixture(db);
  const { admin, caregiver, family } = f.actors;
  const u = success(await begin(f, admin), 201, 'Upload');
  await upload(u);
  const validated = success(await validate(u, admin), 202, 'Upload');
  assert.equal((await commit(other, validated, other.actors.admin)).status, 404);
  assert.equal((await commit(f, validated, family)).status, 404);
  const body = {
    uploadId: validated.id,
    title: 'Synthetic private document',
    category: 'OTHER',
    documentDate: '2026-01-01',
  };
  const doc = success(await api(prefix(f), admin, { method: 'POST', body }), 201, 'Document');
  assert.equal(doc.sharedWithCaregivers, false);
  const path = '/documents/' + doc.id,
    timeline = '/groups/' + f.group + '/timeline?entryType=DOCUMENT_UPLOADED';
  assert.equal((await api(path, caregiver)).status, 404);
  assert.equal((await api(path + '/content', other.actors.admin)).status, 403);
  assert.equal(success(await api(timeline, admin), 200, 'TimelinePage').items.length, 1);
  assert.equal(success(await api(timeline, caregiver), 200, 'TimelinePage').items.length, 0);
  const shared = success(await share(path, admin, doc.version, true), 200, 'Document');
  assert.equal(
    success(await api(timeline, caregiver), 200, 'TimelinePage').items[0].referenceId,
    doc.id,
  );
  const archived = success(
    await api(path, admin, { method: 'DELETE', version: shared.version }),
    200,
    'Document',
  );
  assert.equal(archived.isArchived, true);
  assert.equal(success(await api(timeline, caregiver), 200, 'TimelinePage').items.length, 0);
  assert.equal((await api(path + '/content', caregiver)).status, 404);
});

test('QA-VAULT-08 recipient read-only assignment permissions, explicit provenance and restricted task links', async () => {
  const f = await fixture(db);
  const { admin, family, caregiver, outsider: recipient } = f.actors;
  const now = new Date();
  await db.collection('group_memberships').insertOne({
    groupId: f.group,
    userId: recipient.userId,
    role: 'CARE_RECIPIENT',
    relationLabel: 'Synthetic recipient',
    joinedAt: now,
    createdAt: now,
    updatedAt: now,
    version: 1,
  });
  await db
    .collection('care_groups')
    .updateOne({ _id: f.group }, { $inc: { activeMemberCount: 1, membershipVersion: 1 } });
  const u = success(await begin(f, admin), 201, 'Upload');
  await upload(u);
  const validated = success(await validate(u, admin), 202, 'Upload');
  const summary = 'Fictional user-provided text; no clinical interpretation.';
  const body = {
    uploadId: validated.id,
    title: 'Synthetic private attachment',
    category: 'LAB_REPORT',
    documentDate: '2026-01-01',
    summary,
  };
  const missing = await api(prefix(f), admin, { method: 'POST', body });
  assert.equal(missing.status, 422);
  assert.equal(await db.collection('medical_documents').countDocuments({ groupId: f.group }), 0);
  const doc = success(
    await api(prefix(f), admin, {
      method: 'POST',
      body: { ...body, summaryProvenance: 'USER_ENTERED' },
    }),
    201,
    'Document',
  );
  assert.equal(doc.summary, summary);
  assert.equal(doc.summaryProvenance, 'USER_ENTERED');
  assert.equal(doc.sharedWithCaregivers, false);
  const docPath = '/documents/' + doc.id;
  const privateRead = success(await api(docPath, recipient), 200, 'Document');
  assert.equal(privateRead.summary, summary);
  assert.equal(privateRead.summaryProvenance, 'USER_ENTERED');
  const bytes = await api(docPath + '/content', recipient);
  assert.equal(bytes.status, 200);
  assert.deepEqual(bytes.data, png);
  assert.equal((await api(docPath, caregiver)).status, 404);
  const taskBody = {
    type: 'ERRAND',
    title: 'Fictional linked handover',
    scheduledAt: new Date(Date.now() + 3600000).toISOString(),
    requiresDocumentUpload: false,
    assigneeId: String(caregiver.userId),
    prerequisiteDocIds: [doc.id],
    checklist: [{ label: 'Synthetic review' }],
  };
  const tasks = '/groups/' + f.group + '/tasks';
  assert.equal((await api(tasks, recipient, { method: 'POST', body: taskBody })).status, 403);
  const task = success(await api(tasks, family, { method: 'POST', body: taskBody }), 201, 'Task');
  assert.deepEqual(task.prerequisiteDocIds, [doc.id]);
  const taskPath = '/tasks/' + task.id;
  assert.deepEqual(success(await api(taskPath, caregiver), 200, 'Task').prerequisiteDocIds, []);
  assert.deepEqual(success(await api(taskPath, recipient), 200, 'Task').prerequisiteDocIds, [
    doc.id,
  ]);
  assert.equal(
    (
      await api(taskPath + '/respond', recipient, {
        method: 'POST',
        version: task.version,
        body: { assignmentVersion: task.assignmentVersion, action: 'ACCEPT' },
      })
    ).status,
    403,
  );
  const shared = success(await share(docPath, admin, doc.version, true), 200, 'Document');
  assert.deepEqual(success(await api(taskPath, caregiver), 200, 'Task').prerequisiteDocIds, [
    doc.id,
  ]);
  success(await share(docPath, admin, shared.version, false), 200, 'Document');
  assert.deepEqual(success(await api(taskPath, caregiver), 200, 'Task').prerequisiteDocIds, []);
  assert.equal((await api(docPath + '/content', caregiver)).status, 404);
});
