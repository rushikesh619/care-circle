import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { fixture, qaDatabase, baseUrl } from './fixtures.mjs';
import { output } from '../server/contracts.mts';

let db;
before(async () => {
  db = await qaDatabase();
  assert.equal(db.databaseName, 'carecircle_qa_' + process.env.CARE_CIRCLE_QA_RUN);
});
after(async () => {
  await mongoose.disconnect();
});
async function call(path, actor, { method = 'GET', body, version, key = randomUUID() } = {}) {
  const response = await fetch(baseUrl() + '/api/v2' + path, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
    headers: {
      Origin: baseUrl(),
      Authorization: 'Bearer ' + actor.token,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(method === 'GET' ? {} : { 'Idempotency-Key': key }),
      ...(version ? { 'If-Match': '"' + version + '"' } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = response.status === 204 ? null : await response.json();
  if (response.status >= 400) output('Error', data);
  return { status: response.status, data };
}
function ok(result, status, schema) {
  assert.equal(result.status, status);
  return output(schema, result.data);
}
const checklist = (f) => '/tasks/' + f.task + '/checklist/' + f.check;

test('QA-BIZ-01 real handover creation, acceptance, note, checklist and completion', async () => {
  const f = await fixture(db);
  const { admin, caregiver, family, outsider } = f.actors;
  const path = '/groups/' + f.group + '/tasks';
  const body = {
    type: 'ERRAND',
    title: 'Fictional new handover',
    scheduledAt: new Date(Date.now() + 3600000).toISOString(),
    requiresDocumentUpload: false,
    assigneeId: String(caregiver.userId),
    checklist: [{ label: 'Synthetic item' }],
  };
  for (const actor of [caregiver, outsider])
    assert.equal((await call(path, actor, { method: 'POST', body })).status, 403);
  const opts = { method: 'POST', body, key: randomUUID() };
  let row = ok(await call(path, admin, opts), 201, 'Task');
  assert.equal(ok(await call(path, admin, opts), 201, 'Task').id, row.id);
  assert.equal(row.assignmentStatus, 'PENDING_ACCEPTANCE');
  const task = '/tasks/' + row.id;
  const accept = {
    method: 'POST',
    version: row.version,
    body: { assignmentVersion: row.assignmentVersion, action: 'ACCEPT' },
  };
  assert.equal((await call(task + '/respond', family, accept)).status, 403);
  row = ok(await call(task + '/respond', caregiver, accept), 200, 'Task');
  assert.equal(row.assignmentStatus, 'ACCEPTED');
  assert.equal(Object.hasOwn(row, 'outcome'), false);
  row = ok(
    await call(task + '/notes', caregiver, {
      method: 'POST',
      version: row.version,
      body: {
        assignmentVersion: row.assignmentVersion,
        text: 'Synthetic note',
        clientOccurredAt: new Date().toISOString(),
      },
    }),
    200,
    'Task',
  );
  assert.equal(
    await db
      .collection('task_notes')
      .countDocuments({ taskId: new mongoose.Types.ObjectId(row.id) }),
    1,
  );
  const completion = {
    method: 'POST',
    version: row.version,
    body: {
      assignmentVersion: row.assignmentVersion,
      summaryNote: 'Synthetic completion evidence',
      uploadedDocIds: [],
    },
  };
  const denied = await call(task + '/complete', caregiver, completion);
  assert.equal(denied.status, 422);
  assert.equal(denied.data.error.code, 'INCOMPLETE_CHECKLIST_REASON_REQUIRED');
  assert.equal(
    (await db.collection('tasks').findOne({ _id: new mongoose.Types.ObjectId(row.id) })).version,
    row.version,
  );
  row = ok(
    await call(task + '/checklist/' + row.checklist[0].id, caregiver, {
      method: 'PATCH',
      version: row.version,
      body: {
        assignmentVersion: row.assignmentVersion,
        isDone: true,
        clientOccurredAt: new Date().toISOString(),
      },
    }),
    200,
    'Task',
  );
  row = ok(
    await call(task + '/complete', caregiver, { ...completion, version: row.version }),
    200,
    'Task',
  );
  assert.equal(row.executionStatus, 'COMPLETED');
  assert.equal(row.outcome.summaryNote, completion.body.summaryNote);
  assert.equal(row.outcome.revision, 1);
  const stored = await db.collection('tasks').findOne({ _id: new mongoose.Types.ObjectId(row.id) });
  assert.equal(stored.executionStatus, 'COMPLETED');
  assert.equal(
    await db.collection('task_outcome_revisions').countDocuments({ taskId: stored._id }),
    1,
  );
});

test('QA-RBAC-02 group edit role matrix, invalid timezone and stale version', async () => {
  const f = await fixture(db);
  const { admin, family, caregiver, outsider } = f.actors;
  const path = '/groups/' + f.group;
  const body = { name: 'Updated fictional group' };
  for (const actor of [caregiver, outsider]) {
    assert.equal((await call(path, actor, { method: 'PATCH', body, version: 1 })).status, 403);
    assert.equal((await db.collection('care_groups').findOne({ _id: f.group })).version, 1);
  }
  assert.equal(
    (await call(path, admin, { method: 'PATCH', body: { timezone: 'Invalid/Zone' }, version: 1 }))
      .status,
    422,
  );
  const updated = ok(await call(path, family, { method: 'PATCH', body, version: 1 }), 200, 'Group');
  assert.equal(updated.name, body.name);
  assert.equal(updated.version, 2);
  assert.equal((await call(path, admin, { method: 'PATCH', body, version: 1 })).status, 409);
});

for (const collection of ['audit_logs', 'outbox_events', 'idempotency_records']) {
  test(
    'QA-TX-TASK ' + collection + ' rejects checklist mutation without partial state',
    async () => {
      const f = await fixture(db);
      const before = await db.collection('care_groups').findOne({ _id: f.group });
      const info = await db.listCollections({ name: collection }).next();
      assert.ok(info);
      const previous = info.options ?? {};
      const opts = {
        method: 'PATCH',
        key: randomUUID(),
        version: 1,
        body: { assignmentVersion: 1, isDone: true, clientOccurredAt: new Date().toISOString() },
      };
      await db.command({
        collMod: collection,
        validator: { groupId: { $ne: f.group } },
        validationAction: 'error',
        validationLevel: 'strict',
      });
      try {
        assert.equal((await call(checklist(f), f.actors.caregiver, opts)).status, 503);
        const row = await db.collection('tasks').findOne({ _id: f.task });
        assert.equal(row.version, 1);
        assert.equal(row.checklist[0].isDone, false);
        assert.equal(
          (await db.collection('care_groups').findOne({ _id: f.group })).authFence,
          before.authFence,
        );
        for (const c of ['audit_logs', 'outbox_events', 'idempotency_records'])
          assert.equal(await db.collection(c).countDocuments({ groupId: f.group }), 0);
      } finally {
        await db.command({
          collMod: collection,
          validator: previous.validator ?? {},
          validationAction: previous.validationAction ?? 'error',
          validationLevel: previous.validationLevel ?? 'strict',
        });
      }
      assert.equal(ok(await call(checklist(f), f.actors.caregiver, opts), 200, 'Task').version, 2);
      assert.equal(ok(await call(checklist(f), f.actors.caregiver, opts), 200, 'Task').version, 2);
      for (const c of ['audit_logs', 'outbox_events', 'idempotency_records'])
        assert.equal(await db.collection(c).countDocuments({ groupId: f.group }), 1);
    },
  );
}
test('QA-CONCURRENT-01 independent checklist and dose mutations converge without lost updates', async () => {
  const f = await fixture(db);
  const actor = f.actors.caregiver;
  const a = {
    method: 'PATCH',
    version: 1,
    body: { assignmentVersion: 1, isDone: true, clientOccurredAt: new Date().toISOString() },
  };
  const b = {
    method: 'POST',
    version: 1,
    body: { status: 'TAKEN', actedAt: new Date().toISOString() },
  };
  const results = await Promise.all([
    call(checklist(f), actor, a),
    call('/medication-logs/' + f.dose + '/ack', f.actors.family, b),
  ]);
  assert.deepEqual(
    results.map((x) => x.status),
    [200, 200],
  );
  assert.equal((await db.collection('tasks').findOne({ _id: f.task })).checklist[0].isDone, true);
  assert.equal((await db.collection('medication_logs').findOne({ _id: f.dose })).status, 'TAKEN');
  for (const c of ['audit_logs', 'outbox_events', 'idempotency_records'])
    assert.equal(await db.collection(c).countDocuments({ groupId: f.group }), 2);
});

test('QA-BIZ-02 legacy null outcome is omitted in task read and checklist response', async () => {
  const f = await fixture(db);
  await db.collection('tasks').updateOne({ _id: f.task }, { $set: { outcome: null } });
  const actor = f.actors.caregiver;
  const read = ok(await call('/tasks/' + f.task, actor), 200, 'Task');
  assert.equal(Object.hasOwn(read, 'outcome'), false);
  const updated = ok(
    await call(checklist(f), actor, {
      method: 'PATCH',
      version: 1,
      body: { assignmentVersion: 1, isDone: true, clientOccurredAt: new Date().toISOString() },
    }),
    200,
    'Task',
  );
  assert.equal(updated.version, 2);
  assert.equal(updated.checklist[0].isDone, true);
  assert.equal(Object.hasOwn(updated, 'outcome'), false);
  assert.equal((await db.collection('tasks').findOne({ _id: f.task })).version, 2);
});
