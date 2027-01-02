import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { fixture, qaDatabase, baseUrl, expectedDatabase } from './fixtures.mjs';
import { output } from '../server/contracts.mts';

let db;
before(async () => {
  db = await qaDatabase();
  assert.equal(db.databaseName, expectedDatabase());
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
        severity: 'HIGH',
        clientOccurredAt: new Date().toISOString(),
      },
    }),
    200,
    'Task',
  );
  assert.deepEqual(row.noteSummary, {
    total: 1,
    LOW: 0,
    MEDIUM: 0,
    HIGH: 1,
    CRITICAL: 0,
    UNRATED: 0,
  });
  assert.equal(
    (await db.collection('task_notes').findOne({ taskId: new mongoose.Types.ObjectId(row.id) }))
      .severity,
    'HIGH',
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

async function addRecipient(f) {
  const recipient = f.actors.outsider;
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
    .updateOne({ _id: f.group }, { $inc: { activeMemberCount: 1 } });
  return recipient;
}
function denied(result, status, code) {
  assert.equal(result.status, status);
  if (code) assert.equal(result.data.error.code, code);
  assert.deepEqual(Object.keys(result.data), ['error']);
}
const oid = (value) => new mongoose.Types.ObjectId(value);
async function rejectActors(path, actors, options, status = 403) {
  for (const actor of actors) denied(await call(path, actor, options), status);
}
async function groupCounts(group) {
  const collections = ['audit_logs', 'outbox_events', 'idempotency_records'];
  return Promise.all(collections.map((c) => db.collection(c).countDocuments({ groupId: group })));
}
async function faultFor(collection, group, action) {
  const info = await db.listCollections({ name: collection }).next();
  assert.ok(info, 'Expected initialized collection ' + collection);
  const previous = info.options ?? {};
  await db.command({
    collMod: collection,
    validator: { groupId: { $ne: group } },
    validationAction: 'error',
    validationLevel: 'strict',
  });
  try {
    await action();
  } finally {
    await db.command({
      collMod: collection,
      validator: previous.validator ?? {},
      validationAction: previous.validationAction ?? 'error',
      validationLevel: previous.validationLevel ?? 'strict',
    });
  }
}

test('QA-BIZ-03 decline, reassign, stale assignee rejection and cancellation', async () => {
  const f = await fixture(db),
    other = await fixture(db);
  const recipient = await addRecipient(f);
  const { admin, family, caregiver } = f.actors;
  const path = '/tasks/' + f.task;
  // Start from an unassigned handover: the fixture's is already the caregiver's, and assigning
  // it to the member who holds it is refused (SAME_ASSIGNEE, checked below).
  await db
    .collection('tasks')
    .updateOne(
      { _id: f.task },
      { $set: { assigneeId: null, assignmentStatus: 'UNASSIGNED' }, $unset: { assignedAt: '' } },
    );
  const assign = { method: 'PATCH', version: 1, body: { assigneeId: String(caregiver.userId) } };
  await rejectActors(path + '/assign', [caregiver, recipient, other.actors.admin], assign);
  denied(
    await call(path + '/assign', admin, {
      ...assign,
      body: { assigneeId: String(other.actors.caregiver.userId) },
    }),
    422,
    'INVALID_ASSIGNEE',
  );
  let row = ok(await call(path + '/assign', admin, assign), 200, 'Task');
  assert.equal(row.assignmentStatus, 'PENDING_ACCEPTANCE');
  assert.equal(row.assignmentVersion, 2);
  const decline = {
    method: 'POST',
    version: row.version,
    body: {
      assignmentVersion: row.assignmentVersion,
      action: 'DECLINE',
      declineReason: 'Synthetic scheduling conflict',
    },
  };
  await rejectActors(
    path + '/respond',
    [admin, family, recipient, other.actors.caregiver],
    decline,
  );
  row = ok(await call(path + '/respond', caregiver, decline), 200, 'Task');
  assert.equal(row.assignmentStatus, 'UNASSIGNED');
  assert.equal(row.assigneeId, null);
  assert.equal(row.assignmentVersion, 3);
  const history = await db
    .collection('task_assignment_history')
    .findOne({ taskId: f.task, action: 'DECLINED' });
  assert.equal(history.reason, decline.body.declineReason);
  row = ok(
    await call(path + '/assign', family, {
      method: 'PATCH',
      version: row.version,
      body: { assigneeId: String(family.userId) },
    }),
    200,
    'Task',
  );
  const accept = {
    method: 'POST',
    version: row.version,
    body: { assignmentVersion: row.assignmentVersion, action: 'ACCEPT' },
  };
  await rejectActors(path + '/respond', [caregiver, recipient, admin], accept);
  denied(
    await call(path + '/respond', family, {
      ...accept,
      body: { ...accept.body, assignmentVersion: 2 },
    }),
    409,
    'ASSIGNMENT_CHANGED',
  );
  row = ok(await call(path + '/respond', family, accept), 200, 'Task');
  assert.equal(row.assignmentStatus, 'ACCEPTED');
  // Reassigning to the member who already holds it is refused; a reassignment needs a reason.
  denied(
    await call(path + '/assign', admin, {
      method: 'PATCH',
      version: row.version,
      body: { assigneeId: String(family.userId), reason: 'Synthetic reason' },
    }),
    422,
    'SAME_ASSIGNEE',
  );
  denied(
    await call(path + '/assign', admin, {
      method: 'PATCH',
      version: row.version,
      body: { assigneeId: String(caregiver.userId) },
    }),
    422,
    'VALIDATION_FAILED',
  );
  // An accepted assignment can still be declined: it goes back unassigned with the reason kept.
  row = ok(
    await call(path + '/respond', family, {
      method: 'POST',
      version: row.version,
      body: {
        assignmentVersion: row.assignmentVersion,
        action: 'DECLINE',
        declineReason: 'Synthetic change of plans after accepting',
      },
    }),
    200,
    'Task',
  );
  assert.equal(row.assignmentStatus, 'UNASSIGNED');
  assert.equal(row.assigneeId, null);
  assert.equal(
    (
      await db
        .collection('task_assignment_history')
        .findOne({ taskId: f.task, reason: 'Synthetic change of plans after accepting' })
    ).action,
    'DECLINED',
  );
  row = ok(
    await call(path + '/assign', admin, {
      method: 'PATCH',
      version: row.version,
      body: { assigneeId: String(family.userId) },
    }),
    200,
    'Task',
  );
  row = ok(
    await call(path + '/assign', admin, {
      method: 'PATCH',
      version: row.version,
      body: { assigneeId: String(caregiver.userId), reason: 'Synthetic availability change' },
    }),
    200,
    'Task',
  );
  assert.equal(row.reassignReason, 'Synthetic availability change');
  assert.equal(
    (
      await db
        .collection('task_assignment_history')
        .findOne({ taskId: f.task, action: 'REASSIGNED', reason: 'Synthetic availability change' })
    ).assigneeId.toString(),
    String(caregiver.userId),
  );
  const cancel = {
    method: 'POST',
    version: row.version,
    body: { reason: 'Synthetic cancellation' },
  };
  await rejectActors(path + '/cancel', [caregiver, recipient, other.actors.admin], cancel);
  row = ok(await call(path + '/cancel', admin, cancel), 200, 'Task');
  assert.equal(row.executionStatus, 'CANCELLED');
  denied(
    await call(path + '/assign', admin, { ...assign, version: row.version }),
    409,
    'INVALID_TRANSITION',
  );
});

test('QA-BIZ-04 invitation approval, secret-free listing, identity binding and replay', async () => {
  const f = await fixture(db),
    other = await fixture(db);
  const { admin, family, caregiver, outsider } = f.actors;
  const path = '/groups/' + f.group;
  const create = {
    method: 'POST',
    body: { role: 'CAREGIVER', relationLabel: 'Synthetic invitation', maxUses: 2 },
    key: randomUUID(),
  };
  await rejectActors(path + '/invites', [family, caregiver, outsider, other.actors.admin], create);
  const created = ok(await call(path + '/invites', admin, create), 201, 'InviteCreated');
  assert.match(created.token, /^[A-Za-z0-9_-]{43}$/);
  const stored = await db.collection('group_invites').findOne({ _id: oid(created.invite.id) });
  assert.notEqual(stored.tokenHash, created.token);
  assert.equal(Object.hasOwn(stored, 'token'), false);
  const list = ok(await call(path + '/invites', admin), 200, 'InvitePage');
  assert.equal(list.items.length, 1);
  assert.equal(JSON.stringify(list).includes(created.token), false);
  assert.equal(JSON.stringify(list).includes(stored.tokenHash), false);
  denied(await call(path + '/invites', admin, create), 409, 'INVITE_SECRET_NOT_REPLAYABLE');
  const accept = { method: 'POST', body: { token: created.token }, key: randomUUID() };
  let redemption = ok(await call('/invites/accept', outsider, accept), 202, 'Redemption');
  assert.equal(redemption.status, 'PENDING_APPROVAL');
  assert.equal(
    ok(await call('/invites/accept', outsider, accept), 202, 'Redemption').id,
    redemption.id,
  );
  denied(await call(path + '/snapshot', outsider), 403);
  const decision = {
    method: 'POST',
    version: redemption.version,
    body: { approve: true },
    key: randomUUID(),
  };
  const decisionPath = path + '/redemptions/' + redemption.id + '/decision';
  await rejectActors(decisionPath, [family, caregiver, outsider, other.actors.admin], decision);
  redemption = ok(await call(decisionPath, admin, decision), 200, 'Redemption');
  assert.equal(redemption.status, 'APPROVED');
  assert.equal(ok(await call(decisionPath, admin, decision), 200, 'Redemption').id, redemption.id);
  assert.equal(
    await db
      .collection('group_memberships')
      .countDocuments({ groupId: f.group, userId: outsider.userId, removedAt: null }),
    1,
  );
  assert.equal(
    (await db.collection('group_invites').findOne({ _id: oid(created.invite.id) })).usedCount,
    1,
  );
  assert.equal((await call(path + '/snapshot', outsider)).status, 200);
  const bound = ok(
    await call(path + '/invites', admin, {
      method: 'POST',
      body: {
        role: 'FAMILY_MEMBER',
        relationLabel: 'Synthetic bound',
        maxUses: 1,
        intendedIdentifier: other.actors.outsider.email,
      },
    }),
    201,
    'InviteCreated',
  );
  denied(
    await call('/invites/accept', other.actors.family, {
      method: 'POST',
      body: { token: bound.token },
    }),
    404,
    'INVITE_NOT_FOUND',
  );
  const options = { method: 'POST', body: { token: bound.token } };
  const results = await Promise.all([
    call('/invites/accept', other.actors.outsider, options),
    call('/invites/accept', other.actors.outsider, options),
  ]);
  assert.deepEqual(
    results.map((x) => x.status),
    [202, 202],
  );
  assert.equal(results[0].data.id, results[1].data.id);
  assert.equal(
    await db
      .collection('group_memberships')
      .countDocuments({ groupId: f.group, userId: other.actors.outsider.userId, removedAt: null }),
    1,
  );
  assert.equal(
    (await db.collection('group_invites').findOne({ _id: oid(bound.invite.id) })).usedCount,
    1,
  );
});

test('QA-BIZ-05 last admin cannot leave; removal revokes access and unassigns work', async () => {
  const f = await fixture(db),
    other = await fixture(db);
  const { admin, family, caregiver, outsider } = f.actors;
  const path = '/groups/' + f.group;
  denied(
    await call(path + '/leave', admin, { method: 'POST', version: 1 }),
    409,
    'LAST_ADMIN_REQUIRED',
  );
  const remove = { method: 'DELETE', version: 1, key: randomUUID() };
  await rejectActors(
    path + '/members/' + caregiver.userId,
    [family, outsider, other.actors.admin],
    remove,
  );
  assert.equal((await call(path + '/members/' + caregiver.userId, admin, remove)).status, 204);
  const task = await db.collection('tasks').findOne({ _id: f.task });
  assert.equal(task.assigneeId, null);
  assert.equal(task.assignmentStatus, 'UNASSIGNED');
  assert.equal(task.assignmentVersion, 2);
  assert.equal(
    await db
      .collection('task_assignment_history')
      .countDocuments({ taskId: f.task, action: 'UNASSIGNED' }),
    1,
  );
  denied(await call(path + '/snapshot', caregiver), 403);
  denied(
    await call(checklist(f), caregiver, {
      method: 'PATCH',
      version: task.version,
      body: {
        assignmentVersion: task.assignmentVersion,
        isDone: true,
        clientOccurredAt: new Date().toISOString(),
      },
    }),
    403,
  );
  assert.equal(
    await db
      .collection('group_memberships')
      .countDocuments({ groupId: f.group, role: 'PRIMARY_ADMIN', removedAt: null }),
    1,
  );
});

function regimen() {
  return {
    name: 'Synthetic PRN regimen',
    dosage: 'Example only',
    instructions: 'No clinical instructions',
    source: 'QA fixture',
    startAt: new Date(Date.now() - 60000).toISOString(),
    frequencyType: 'PRN',
    minIntervalHours: 2,
  };
}
test('QA-BIZ-06 medication create, PRN warning, revision and stop with write roles', async () => {
  const f = await fixture(db),
    other = await fixture(db);
  const recipient = await addRecipient(f);
  const { admin, family, caregiver } = f.actors;
  const path = '/groups/' + f.group + '/medications';
  const body = regimen();
  await rejectActors(path, [caregiver, recipient, other.actors.admin], { method: 'POST', body });
  let med = ok(await call(path, family, { method: 'POST', body }), 201, 'Medication');
  const target = '/medications/' + med.id;
  const filter = { medicationId: oid(med.id) };
  assert.equal(await db.collection('medication_logs').countDocuments(filter), 0);
  const log = {
    method: 'POST',
    version: med.version,
    body: { actedAt: new Date().toISOString(), warningAcknowledged: false },
    key: randomUUID(),
  };
  await rejectActors(target + '/prn-logs', [other.actors.admin], log);
  const first = ok(await call(target + '/prn-logs', caregiver, log), 201, 'Dose');
  assert.equal(first.doseType, 'PRN');
  assert.equal(first.reminderState, 'NOT_APPLICABLE');
  assert.equal(ok(await call(target + '/prn-logs', caregiver, log), 201, 'Dose').id, first.id);
  const second = {
    ...log,
    key: randomUUID(),
    body: { ...log.body, actedAt: new Date().toISOString() },
  };
  denied(await call(target + '/prn-logs', family, second), 409, 'PRN_INTERVAL_WARNING');
  ok(
    await call(target + '/prn-logs', family, {
      ...second,
      body: { ...second.body, warningAcknowledged: true },
    }),
    201,
    'Dose',
  );
  assert.equal(await db.collection('medication_logs').countDocuments(filter), 2);
  const edit = {
    method: 'PATCH',
    version: med.version,
    body: { ...body, name: 'Synthetic revised regimen' },
  };
  await rejectActors(target, [caregiver, recipient, other.actors.admin], edit);
  med = ok(await call(target, admin, edit), 200, 'Medication');
  assert.equal(med.scheduleVersion, 2);
  const stop = {
    method: 'PATCH',
    version: med.version,
    body: { reason: 'Synthetic end of regimen' },
  };
  await rejectActors(target + '/stop', [caregiver, recipient, other.actors.admin], stop);
  med = ok(await call(target + '/stop', family, stop), 200, 'Medication');
  assert.equal(med.isActive, false);
  assert.equal(med.scheduleVersion, 3);
  denied(
    await call(target + '/prn-logs', caregiver, {
      ...log,
      version: med.version,
      key: randomUUID(),
    }),
    409,
    'INVALID_TRANSITION',
  );
  assert.equal(await db.collection('medication_revisions').countDocuments(filter), 3);
  assert.equal(
    (await db.collection('medication_logs').findOne({ _id: oid(first.id) })).medicationName,
    body.name,
  );
});

test('QA-BIZ-06B an edit updates scheduled doses in place and leaves the rest alone', async () => {
  const f = await fixture(db),
    logs = db.collection('medication_logs');
  const { admin, caregiver } = f.actors;
  // Every six hours from three hours from now: the first dose is never due during the test.
  const start = Date.now() + 3 * 3600000,
    { minIntervalHours: _gap, ...common } = regimen(),
    body = {
      ...common,
      startAt: new Date(start).toISOString(),
      frequencyType: 'INTERVAL_HOURS',
      intervalHours: 6,
    };
  let med = ok(
    await call('/groups/' + f.group + '/medications', admin, { method: 'POST', body }),
    201,
    'Medication',
  );
  const target = '/medications/' + med.id,
    all = () =>
      logs
        .find({ medicationId: oid(med.id) })
        .sort({ scheduledAt: 1 })
        .toArray(),
    edit = async (patch) => {
      Object.assign(body, patch);
      med = ok(
        await call(target, admin, { method: 'PATCH', version: med.version, body }),
        200,
        'Medication',
      );
    };
  const first = await all(),
    ids = (rows) => rows.map((d) => String(d._id));
  assert.equal(first.length, 28);
  ok(
    await call('/medication-logs/' + first[0]._id + '/ack', caregiver, {
      method: 'POST',
      version: 1,
      body: { status: 'TAKEN', actedAt: new Date().toISOString() },
    }),
    200,
    'Dose',
  );
  // Nothing changed: no revision and no dose touched.
  await edit({});
  assert.equal(med.scheduleVersion, 1);
  // A change that does not concern the doses.
  await edit({ source: 'Another synthetic source' });
  assert.equal(med.scheduleVersion, 2);
  assert.deepEqual(
    (await all()).slice(1, 28).map((d) => d.version),
    first.slice(1).map(() => 1),
  );
  // New wording reaches the scheduled doses only.
  await edit({ dosage: 'Synthetic new dose' });
  let rows = await all();
  assert.deepEqual(ids(rows).slice(0, 28), ids(first));
  assert.equal(rows[0].dosage, first[0].dosage);
  assert.ok(rows.slice(1).every((d) => d.dosage === 'Synthetic new dose'));
  // Half an hour later: the scheduled doses move; the one already taken stays.
  await edit({ startAt: new Date(start + 1800000).toISOString() });
  rows = await all();
  const taken = rows.find((d) => String(d._id) === String(first[0]._id));
  assert.equal(taken.status, 'TAKEN');
  assert.equal(+taken.scheduledAt, +first[0].scheduledAt);
  const moved = rows.filter((d) => ids(first).slice(1).includes(String(d._id)));
  assert.equal(moved.length, 27);
  const kept = moved.filter((d) => d.status === 'SCHEDULED');
  // A dose pushed over midnight has no new time that day; the others keep their record.
  assert.ok(kept.length >= 20, 'moved in place: ' + kept.length);
  for (const d of rows.filter((x) => x.status === 'SCHEDULED')) {
    assert.equal((+d.scheduledAt - start - 1800000) % (6 * 3600000), 0);
    assert.equal(d.slotKey, d.scheduledAt.toISOString());
  }
  const day = new Date(Date.now() + 12 * 86400000).toISOString().slice(0, 10),
    later = await call('/groups/' + f.group + '/planned-doses?date=' + day, caregiver);
  assert.equal(
    ok(later, 200, 'PlannedDosePage').items.filter((d) => d.medicationId === med.id).length,
    4,
  );
});

test('QA-BIZ-07 claim ownership, conflicting ack, skip reason and correction history', async () => {
  const f = await fixture(db),
    other = await fixture(db);
  const recipient = await addRecipient(f);
  const { admin, family, caregiver } = f.actors;
  const path = '/medication-logs/' + f.dose;
  await rejectActors(path + '/claim', [other.actors.admin], { method: 'POST', version: 1 });
  let dose = ok(
    await call(path + '/claim', caregiver, { method: 'POST', version: 1 }),
    200,
    'Dose',
  );
  assert.equal(dose.claim.userId, String(caregiver.userId));
  denied(
    await call(path + '/claim', family, { method: 'POST', version: dose.version }),
    409,
    'DOSE_CLAIMED',
  );
  denied(
    await call(path + '/release', family, { method: 'POST', version: dose.version }),
    403,
    'FORBIDDEN_RESOURCE_OWNER',
  );
  const ack = {
    method: 'POST',
    version: dose.version,
    body: { status: 'SKIPPED', actedAt: new Date().toISOString(), skipReason: ' ' },
    key: randomUUID(),
  };
  denied(await call(path + '/ack', caregiver, ack), 422, 'SKIP_REASON_REQUIRED');
  denied(
    await call(path + '/ack', family, {
      ...ack,
      body: { ...ack.body, skipReason: 'Synthetic skip' },
    }),
    409,
    'DOSE_CLAIMED',
  );
  dose = ok(
    await call(path + '/release', caregiver, { method: 'POST', version: dose.version }),
    200,
    'Dose',
  );
  assert.equal(dose.claim, null);
  dose = ok(
    await call(path + '/ack', family, {
      ...ack,
      version: dose.version,
      body: { ...ack.body, skipReason: 'Synthetic skip' },
    }),
    200,
    'Dose',
  );
  assert.equal(dose.status, 'SKIPPED');
  const correct = {
    method: 'POST',
    version: dose.version,
    body: { status: 'TAKEN', actedAt: new Date().toISOString(), reason: 'Synthetic correction' },
  };
  await rejectActors(path + '/correct', [caregiver, recipient, other.actors.admin], correct);
  dose = ok(await call(path + '/correct', admin, correct), 200, 'Dose');
  assert.equal(dose.status, 'TAKEN');
  const history = await db
    .collection('dose_history')
    .find({ logId: f.dose })
    .sort({ previousVersion: 1 })
    .toArray();
  assert.equal(history.length, 2);
  assert.equal(history[0].newStatus, 'SKIPPED');
  assert.equal(history[1].previousStatus, 'SKIPPED');
  assert.equal(history[1].reason, correct.body.reason);
});

test('QA-BIZ-08 privacy intake idempotency, ownership and group isolation', async () => {
  const f = await fixture(db),
    other = await fixture(db);
  const { admin, caregiver, outsider } = f.actors;
  const opts = {
    method: 'POST',
    body: { type: 'ACCESS', groupId: String(f.group) },
    key: randomUUID(),
  };
  await rejectActors('/privacy-requests', [outsider, other.actors.admin], opts);
  const row = ok(await call('/privacy-requests', caregiver, opts), 201, 'PrivacyRequest');
  assert.equal(row.status, 'PENDING');
  assert.equal(
    ok(await call('/privacy-requests', caregiver, opts), 201, 'PrivacyRequest').id,
    row.id,
  );
  denied(
    await call('/privacy-requests', caregiver, { ...opts, body: { ...opts.body, type: 'EXPORT' } }),
    409,
    'IDEMPOTENCY_KEY_REUSED',
  );
  denied(await call('/privacy-requests/' + row.id, admin), 404);
  assert.equal(
    ok(await call('/privacy-requests/' + row.id, caregiver), 200, 'PrivacyRequest').id,
    row.id,
  );
  const list = ok(await call('/privacy-requests', caregiver), 200, 'PrivacyRequestPage');
  assert.equal(list.items.length, 1);
  assert.equal(
    ok(await call('/privacy-requests', admin), 200, 'PrivacyRequestPage').items.length,
    0,
  );
  assert.equal(
    await db.collection('privacy_requests').countDocuments({ userId: caregiver.userId }),
    1,
  );
});

for (const collection of [
  'task_outcome_revisions',
  'timeline_entries',
  'audit_logs',
  'outbox_events',
  'idempotency_records',
]) {
  test(
    'QA-TX-COMPLETE ' + collection + ' failure rolls back completed task and permits exact retry',
    async () => {
      const f = await fixture(db);
      const group = await db.collection('care_groups').findOne({ _id: f.group });
      const path = '/tasks/' + f.task + '/complete';
      const opts = {
        method: 'POST',
        version: 1,
        key: randomUUID(),
        body: {
          assignmentVersion: 1,
          summaryNote: 'Synthetic completion',
          uploadedDocIds: [],
          incompleteChecklistReason: 'Synthetic incomplete checklist reason',
        },
      };
      await faultFor(collection, f.group, async () => {
        denied(await call(path, f.actors.caregiver, opts), 503);
        const task = await db.collection('tasks').findOne({ _id: f.task });
        assert.equal(task.version, 1);
        assert.equal(task.executionStatus, 'NOT_STARTED');
        assert.equal(task.outcome, undefined);
        assert.deepEqual(await groupCounts(f.group), [0, 0, 0]);
        assert.equal(
          await db.collection('task_outcome_revisions').countDocuments({ taskId: f.task }),
          0,
        );
        assert.equal(
          await db.collection('timeline_entries').countDocuments({ groupId: f.group }),
          0,
        );
        assert.equal(
          (await db.collection('care_groups').findOne({ _id: f.group })).authFence,
          group.authFence,
        );
      });
      const completed = ok(await call(path, f.actors.caregiver, opts), 200, 'Task');
      assert.equal(completed.executionStatus, 'COMPLETED');
      assert.equal(
        ok(await call(path, f.actors.caregiver, opts), 200, 'Task').version,
        completed.version,
      );
      assert.deepEqual(await groupCounts(f.group), [1, 1, 1]);
      assert.equal(
        await db.collection('task_outcome_revisions').countDocuments({ taskId: f.task }),
        1,
      );
      assert.equal(await db.collection('timeline_entries').countDocuments({ groupId: f.group }), 1);
    },
  );
}
for (const collection of ['medication_revisions', 'timeline_entries', 'outbox_events']) {
  test(
    'QA-TX-REGIMEN ' + collection + ' failure rolls back medication edit and permits retry',
    async () => {
      const f = await fixture(db);
      const before = await db.collection('medications').findOne({ _id: f.med });
      const group = await db.collection('care_groups').findOne({ _id: f.group });
      const path = '/medications/' + f.med;
      const opts = { method: 'PATCH', version: 1, key: randomUUID(), body: regimen() };
      await faultFor(collection, f.group, async () => {
        denied(await call(path, f.actors.admin, opts), 503);
        assert.deepEqual(await db.collection('medications').findOne({ _id: f.med }), before);
        assert.deepEqual(await groupCounts(f.group), [0, 0, 0]);
        assert.equal(
          await db.collection('medication_revisions').countDocuments({ medicationId: f.med }),
          0,
        );
        assert.equal(
          await db.collection('timeline_entries').countDocuments({ groupId: f.group }),
          0,
        );
        assert.equal(
          (await db.collection('care_groups').findOne({ _id: f.group })).authFence,
          group.authFence,
        );
      });
      const changed = ok(await call(path, f.actors.admin, opts), 200, 'Medication');
      assert.equal(changed.scheduleVersion, 2);
      assert.equal(
        ok(await call(path, f.actors.admin, opts), 200, 'Medication').version,
        changed.version,
      );
      assert.deepEqual(await groupCounts(f.group), [1, 1, 1]);
      assert.equal(
        await db.collection('medication_revisions').countDocuments({ medicationId: f.med }),
        1,
      );
    },
  );
}

test('QA-TX-MEMBER failure unassigning task rolls back removal, fence and task state', async () => {
  const f = await fixture(db);
  const group = await db.collection('care_groups').findOne({ _id: f.group });
  const task = await db.collection('tasks').findOne({ _id: f.task });
  const filter = { groupId: f.group, userId: f.actors.caregiver.userId };
  const member = await db.collection('group_memberships').findOne(filter);
  const path = '/groups/' + f.group + '/members/' + f.actors.caregiver.userId;
  const opts = { method: 'DELETE', version: 1, key: randomUUID() };
  await faultFor('task_assignment_history', f.group, async () => {
    denied(await call(path, f.actors.admin, opts), 503);
    assert.deepEqual(await db.collection('tasks').findOne({ _id: f.task }), task);
    assert.deepEqual(await db.collection('group_memberships').findOne(filter), member);
    assert.deepEqual(await db.collection('care_groups').findOne({ _id: f.group }), group);
    assert.deepEqual(await groupCounts(f.group), [0, 0, 0]);
  });
  assert.equal((await call(path, f.actors.admin, opts)).status, 204);
  assert.equal((await call(path, f.actors.admin, opts)).status, 204);
  assert.equal((await db.collection('tasks').findOne({ _id: f.task })).assignmentVersion, 2);
  assert.equal(
    await db.collection('task_assignment_history').countDocuments({ taskId: f.task }),
    1,
  );
});

test('QA-BIZ-09 one identity has different roles across circles and no cross-circle write rights', async () => {
  const a = await fixture(db),
    b = await fixture(db),
    actor = a.actors.admin;
  const now = new Date();
  await db.collection('group_memberships').insertOne({
    groupId: b.group,
    userId: actor.userId,
    role: 'CAREGIVER',
    relationLabel: 'Synthetic cross-circle caregiver',
    joinedAt: now,
    createdAt: now,
    updatedAt: now,
    version: 1,
  });
  await db
    .collection('care_groups')
    .updateOne({ _id: b.group }, { $inc: { activeMemberCount: 1, membershipVersion: 1 } });
  const groups = ok(await call('/groups', actor), 200, 'GroupPage').items;
  assert.equal(groups.find((g) => g.id === String(a.group)).role, 'PRIMARY_ADMIN');
  assert.equal(groups.find((g) => g.id === String(b.group)).role, 'CAREGIVER');
  const change = { method: 'PATCH', version: 1, body: { name: 'Fictional changed group' } };
  denied(await call('/groups/' + b.group, actor, change), 403);
  assert.equal(
    ok(await call('/groups/' + a.group, actor, change), 200, 'Group').name,
    change.body.name,
  );
  const tasks = ok(await call('/groups/' + b.group + '/tasks', actor), 200, 'TaskPage');
  assert.equal(tasks.items.length, 0);
  denied(await call('/tasks/' + b.task, actor), 404);
  assert.equal((await db.collection('care_groups').findOne({ _id: b.group })).version, 1);
});
test('QA-BIZ-10 emergency contacts validation, attestation, revision and write authorization', async () => {
  const f = await fixture(db),
    other = await fixture(db),
    recipient = await addRecipient(f);
  const { admin, family, caregiver } = f.actors,
    path = '/groups/' + f.group + '/emergency-contacts';
  const contact = {
    name: 'Synthetic contact',
    category: 'FAMILY',
    phone: '+12025550101',
    priority: 1,
  };
  const opts = { method: 'PUT', version: 1, body: { contacts: [contact] } };
  await rejectActors(path, [caregiver, recipient, other.actors.admin], opts);
  denied(
    await call(path, admin, {
      ...opts,
      body: { contacts: [contact, { ...contact, name: 'Duplicate priority' }] },
    }),
    422,
    'VALIDATION_FAILED',
  );
  let group = ok(await call(path, family, opts), 200, 'Group');
  let saved = group.emergencyContacts[0];
  assert.equal(saved.verifiedAt, null);
  const confirm = { method: 'POST', version: group.version };
  await rejectActors(
    path + '/' + saved.id + '/confirm',
    [caregiver, recipient, other.actors.admin],
    confirm,
  );
  group = ok(await call(path + '/' + saved.id + '/confirm', admin, confirm), 200, 'Group');
  saved = group.emergencyContacts[0];
  assert.ok(saved.verifiedAt);
  const verifiedAt = saved.verifiedAt;
  const update = { ...contact, id: saved.id };
  group = ok(
    await call(path, family, {
      method: 'PUT',
      version: group.version,
      body: { contacts: [{ ...update, priority: 2 }] },
    }),
    200,
    'Group',
  );
  assert.equal(group.emergencyContacts[0].verifiedAt, verifiedAt);
  group = ok(
    await call(path, family, {
      method: 'PUT',
      version: group.version,
      body: { contacts: [{ ...update, phone: '+12025550102' }] },
    }),
    200,
    'Group',
  );
  assert.equal(group.emergencyContacts[0].verifiedAt, null);
  const read = await call(path, caregiver);
  assert.equal(read.status, 200);
  assert.equal(read.data[0].phone, '+12025550102');
});
test('QA-BIZ-11 invite reveal, rotation, revocation and expiry tombstone', async () => {
  const f = await fixture(db),
    other = await fixture(db);
  const { admin, family, caregiver, outsider } = f.actors;
  const path = '/groups/' + f.group + '/invites';
  const body = { role: 'CAREGIVER', relationLabel: 'Synthetic invitation', maxUses: 2 };
  const invite = ok(await call(path, admin, { method: 'POST', body }), 201, 'InviteCreated');
  const target = path + '/' + invite.invite.id;
  await rejectActors(target + '/reveal', [family, caregiver, other.actors.admin], {
    method: 'POST',
  });
  assert.ok(
    ok(await call(target + '/reveal', admin, { method: 'POST' }), 200, 'InviteCreated').token ===
      invite.token,
    'Reveal did not return the current code',
  );
  const rotate = { method: 'POST', version: invite.invite.version };
  await rejectActors(target + '/rotate', [family, caregiver, other.actors.admin], rotate);
  const rotated = ok(await call(target + '/rotate', admin, rotate), 200, 'InviteCreated');
  assert.ok(rotated.token !== invite.token, 'Invite code did not rotate');
  denied(
    await call('/invites/accept', outsider, { method: 'POST', body: { token: invite.token } }),
    404,
    'INVITE_NOT_FOUND',
  );
  const pending = ok(
    await call('/invites/accept', outsider, { method: 'POST', body: { token: rotated.token } }),
    202,
    'Redemption',
  );
  assert.equal(pending.status, 'PENDING_APPROVAL');
  assert.equal(
    (await call(target, admin, { method: 'DELETE', version: rotated.invite.version })).status,
    204,
  );
  assert.equal(
    (await db.collection('invite_redemptions').findOne({ _id: oid(pending.id) })).status,
    'REJECTED',
  );
  denied(await call(target + '/reveal', admin, { method: 'POST' }), 409, 'INVALID_TRANSITION');
  const exp = ok(await call(path, admin, { method: 'POST', body }), 201, 'InviteCreated');
  await db.collection('group_invites').updateOne(
    { _id: oid(exp.invite.id) },
    {
      $set: {
        expiresAt: new Date(Date.now() - 1000),
        purgeAfter: new Date(Date.now() + 86400000),
      },
    },
  );
  for (let i = 0; i < 2; i++)
    denied(
      await call('/invites/accept', other.actors.outsider, {
        method: 'POST',
        body: { token: exp.token },
      }),
      410,
      'INVITE_EXPIRED',
    );
  assert.equal(await db.collection('group_invites').countDocuments({ _id: oid(exp.invite.id) }), 1);
});

test('QA-BIZ-12 last available membership slot admits only one concurrent bound invitation', async () => {
  const f = await fixture(db),
    other = await fixture(db);
  const now = new Date();
  const users = Array.from({ length: 96 }, () => new mongoose.Types.ObjectId());
  await db.collection('users').insertMany(
    users.map((_id) => ({
      _id,
      synthetic: true,
      name: 'Fictional capacity member',
      timezone: 'Asia/Kolkata',
      emailNormalized: 'qa-' + _id + '@example.test',
      emailVerifiedAt: now,
      sessionEpoch: 1,
      version: 1,
      createdAt: now,
      updatedAt: now,
    })),
  );
  await db.collection('group_memberships').insertMany(
    users.map((userId) => ({
      groupId: f.group,
      userId,
      role: 'FAMILY_MEMBER',
      relationLabel: 'Synthetic capacity fixture',
      joinedAt: now,
      createdAt: now,
      updatedAt: now,
      version: 1,
    })),
  );
  await db
    .collection('care_groups')
    .updateOne({ _id: f.group }, { $set: { activeMemberCount: 99 } });
  const actors = [f.actors.outsider, other.actors.outsider];
  const invites = [];
  for (const actor of actors) {
    invites.push(
      ok(
        await call('/groups/' + f.group + '/invites', f.actors.admin, {
          method: 'POST',
          body: {
            role: 'FAMILY_MEMBER',
            relationLabel: 'Synthetic last-slot invitation',
            maxUses: 1,
            intendedIdentifier: actor.email,
          },
        }),
        201,
        'InviteCreated',
      ),
    );
  }
  const results = await Promise.all(
    actors.map((actor, i) =>
      call('/invites/accept', actor, { method: 'POST', body: { token: invites[i].token } }),
    ),
  );
  assert.deepEqual(results.map((x) => x.status).sort(), [202, 422]);
  denied(
    results.find((x) => x.status === 422),
    422,
    'GROUP_CAPACITY_REACHED',
  );
  const winner = results.findIndex((x) => x.status === 202),
    loser = 1 - winner;
  assert.equal(output('Redemption', results[winner].data).status, 'APPROVED');
  const members = db.collection('group_memberships');
  assert.equal(await members.countDocuments({ groupId: f.group, removedAt: null }), 100);
  assert.equal(
    await members.countDocuments({
      groupId: f.group,
      userId: actors[winner].userId,
      removedAt: null,
    }),
    1,
  );
  assert.equal(await members.countDocuments({ groupId: f.group, userId: actors[loser].userId }), 0);
  const group = await db.collection('care_groups').findOne({ _id: f.group });
  assert.equal(group.activeMemberCount, 100);
  assert.equal(group.activeAdminCount, 1);
  assert.equal(
    (await db.collection('group_invites').findOne({ _id: oid(invites[winner].invite.id) }))
      .usedCount,
    1,
  );
  assert.equal(
    (await db.collection('group_invites').findOne({ _id: oid(invites[loser].invite.id) }))
      .usedCount,
    0,
  );
  assert.equal(
    await db
      .collection('invite_redemptions')
      .countDocuments({ groupId: f.group, userId: actors[loser].userId }),
    0,
  );
  denied(await call('/groups/' + f.group + '/snapshot', actors[loser]), 403);
});

test('QA-BIZ-13 stale checklist cannot override authoritative state using manipulated client clock', async () => {
  const f = await fixture(db),
    actor = f.actors.caregiver;
  const first = {
    method: 'PATCH',
    version: 1,
    body: {
      assignmentVersion: 1,
      isDone: true,
      clientOccurredAt: new Date(Date.now() - 86400000).toISOString(),
    },
  };
  const changed = ok(await call(checklist(f), actor, first), 200, 'Task');
  assert.equal(changed.version, 2);
  assert.equal(changed.checklist[0].isDone, true);
  const row = await db.collection('tasks').findOne({ _id: f.task });
  assert.ok(
    +row.checklist[0].modifiedAt > Date.now() - 60000,
    'Server timestamp must be authoritative',
  );
  const stale = {
    method: 'PATCH',
    version: 1,
    body: {
      assignmentVersion: 1,
      isDone: false,
      clientOccurredAt: new Date(Date.now() + 86400000).toISOString(),
    },
  };
  const counts = await groupCounts(f.group);
  denied(await call(checklist(f), actor, stale), 409, 'VERSION_CONFLICT');
  assert.deepEqual(await groupCounts(f.group), counts);
  const unchanged = await db.collection('tasks').findOne({ _id: f.task });
  assert.equal(unchanged.version, 2);
  assert.equal(unchanged.checklist[0].isDone, true);
  assert.equal(+unchanged.checklist[0].modifiedAt, +row.checklist[0].modifiedAt);
});

test('QA-AUDIT-01 application mutations preserve earlier audit rows and exclude note payloads and credentials from audit/outbox metadata', async () => {
  const f = await fixture(db),
    actor = f.actors.caregiver;
  const audit = db.collection('audit_logs');
  const marker = 'fictional-private-note-' + randomUUID();
  const tokenMarker = 'fictional-token-marker-' + randomUUID();
  const first = {
    method: 'POST',
    version: 1,
    key: randomUUID(),
    body: {
      assignmentVersion: 1,
      text: marker + ' ' + tokenMarker,
      clientOccurredAt: new Date().toISOString(),
    },
  };
  const path = '/tasks/' + f.task + '/notes';
  const changed = ok(await call(path, actor, first), 200, 'Task');
  assert.equal(changed.version, 2);
  const initial = await audit.find({ groupId: f.group, entityId: f.task }).toArray();
  assert.equal(initial.length, 1);
  assert.equal(initial[0].action, 'TASK_NOTE_ADDED');
  const replay = ok(await call(path, actor, first), 200, 'Task');
  assert.equal(replay.version, 2);
  assert.equal(await audit.countDocuments({ groupId: f.group, entityId: f.task }), 1);
  assert.equal(
    (
      await call(checklist(f), actor, {
        method: 'PATCH',
        version: 2,
        body: { assignmentVersion: 1, isDone: true, clientOccurredAt: new Date().toISOString() },
      })
    ).status,
    200,
  );
  assert.deepEqual(await audit.findOne({ _id: initial[0]._id }), initial[0]);
  assert.equal(await audit.countDocuments({ groupId: f.group, entityId: f.task }), 2);
  const target = '/groups/' + f.group + '/audit-logs';
  for (const allowed of [f.actors.admin, f.actors.family]) {
    const page = ok(await call(target, allowed), 200, 'AuditPage');
    assert.ok(page.items.some((x) => x.id === String(initial[0]._id)));
  }
  for (const forbidden of [actor, f.actors.outsider]) denied(await call(target, forbidden), 403);
  assert.equal(
    (await db.collection('task_notes').findOne({ taskId: f.task })).text,
    first.body.text,
  );
  for (const collection of ['audit_logs', 'outbox_events']) {
    const content = JSON.stringify(
      await db.collection(collection).find({ groupId: f.group }).toArray(),
    );
    for (const sensitive of [marker, tokenMarker, actor.token, actor.password])
      assert.equal(content.includes(sensitive), false, 'Sensitive fixture value in metadata');
  }
  const publicAudit = JSON.stringify(ok(await call(target, f.actors.admin), 200, 'AuditPage'));
  for (const sensitive of [marker, tokenMarker, actor.token, actor.password])
    assert.equal(publicAudit.includes(sensitive), false);
});

// Freeze the implemented mutation scope: test permitted roles, forbidden roles,
// an unrelated account, stale versions, exact replays and absence of denied writes.
const managers = ['admin', 'family'];
const assignees = ['admin', 'family', 'caregiver'];
const members = ['admin', 'family', 'caregiver', 'recipient'];
const scopeCollections = [
  'tasks',
  'task_notes',
  'task_assignment_history',
  'task_outcome_revisions',
  'medications',
  'medication_revisions',
  'medication_logs',
  'dose_history',
  'emergency_notes',
  'timeline_entries',
  'notifications',
  'job_execution_records',
  'audit_logs',
  'outbox_events',
  'idempotency_records',
];
async function scopeState(f, includeGroup = true) {
  const rows = await Promise.all(
    scopeCollections.map(async (name) => [
      name,
      await db.collection(name).find({ groupId: f.group }).sort({ _id: 1 }).toArray(),
    ]),
  );
  return Object.fromEntries(
    includeGroup
      ? [...rows, ['group', await db.collection('care_groups').findOne({ _id: f.group })]]
      : rows,
  );
}
const taskResource = (f) => '/tasks/' + f.task;
const doseResource = (f) => '/medication-logs/' + f.dose;
const ownerSetup = async (f, role) => {
  await db
    .collection('tasks')
    .updateOne({ _id: f.task }, { $set: { assigneeId: f.actors[role].userId } });
};
const mutationCoverage = [
  {
    id: 'QA-EXIST-01',
    operation: 'patch_tasks_taskId',
    allowed: managers,
    schema: 'Task',
    method: 'PATCH',
    path: taskResource,
    body: () => ({ title: 'Fictional revised handover' }),
    check: (x) => assert.equal(x.title, 'Fictional revised handover'),
  },
  {
    id: 'QA-EXIST-02',
    operation: 'patch_tasks_taskId_assign',
    allowed: managers,
    schema: 'Task',
    method: 'PATCH',
    path: (f) => taskResource(f) + '/assign',
    body: (f) => ({
      assigneeId: String(f.actors.family.userId),
      reason: 'Fictional availability change',
    }),
    check: (x) => {
      assert.equal(x.assignmentStatus, 'PENDING_ACCEPTANCE');
      assert.equal(x.reassignReason, 'Fictional availability change');
    },
  },
  {
    id: 'QA-EXIST-03',
    operation: 'post_tasks_taskId_cancel',
    allowed: ['admin'],
    schema: 'Task',
    method: 'POST',
    path: (f) => taskResource(f) + '/cancel',
    body: () => ({ reason: 'Fictional cancellation' }),
    check: (x) => assert.equal(x.executionStatus, 'CANCELLED'),
  },
  {
    id: 'QA-EXIST-04',
    operation: 'post_tasks_taskId_cancel',
    allowed: ['admin', 'family'],
    schema: 'Task',
    method: 'POST',
    path: (f) => taskResource(f) + '/cancel',
    setup: async (f) => {
      await db
        .collection('tasks')
        .updateOne({ _id: f.task }, { $set: { createdBy: f.actors.family.userId } });
    },
    body: () => ({ reason: 'Fictional creator cancellation' }),
    check: (x) => assert.equal(x.executionStatus, 'CANCELLED'),
  },
  {
    id: 'QA-EXIST-05',
    operation: 'post_tasks_taskId_notes',
    allowed: assignees,
    ownerOnly: true,
    setup: ownerSetup,
    schema: 'Task',
    method: 'POST',
    path: (f) => taskResource(f) + '/notes',
    body: () => ({
      assignmentVersion: 1,
      text: 'Fictional note for role test',
      clientOccurredAt: new Date().toISOString(),
    }),
    check: async (_x, f, role) => {
      const n = await db.collection('task_notes').findOne({ groupId: f.group, taskId: f.task });
      assert.equal(String(n.authorId), String(f.actors[role].userId));
    },
  },
  {
    id: 'QA-EXIST-06',
    operation: 'patch_tasks_taskId_checklist_itemId',
    allowed: assignees,
    ownerOnly: true,
    setup: ownerSetup,
    schema: 'Task',
    method: 'PATCH',
    path: checklist,
    body: () => ({
      assignmentVersion: 1,
      isDone: true,
      clientOccurredAt: new Date().toISOString(),
    }),
    check: (x) => assert.equal(x.checklist[0].isDone, true),
  },
  {
    id: 'QA-EXIST-07',
    operation: 'patch_medications_medId_stop',
    allowed: managers,
    schema: 'Medication',
    method: 'PATCH',
    path: (f) => '/medications/' + f.med + '/stop',
    body: () => ({ reason: 'Fictional regimen stop' }),
    check: (x) => assert.equal(x.isActive, false),
  },
  {
    id: 'QA-EXIST-08',
    operation: 'post_medication_logs_logId_correct',
    allowed: managers,
    schema: 'Dose',
    method: 'POST',
    path: (f) => doseResource(f) + '/correct',
    setup: async (f) => {
      ok(
        await call(doseResource(f) + '/ack', f.actors.caregiver, {
          method: 'POST',
          version: 1,
          body: { status: 'TAKEN', actedAt: new Date().toISOString() },
        }),
        200,
        'Dose',
      );
    },
    version: 2,
    body: () => ({
      status: 'SKIPPED',
      skipReason: 'Fictional corrected state',
      reason: 'Fictional correction',
      actedAt: new Date().toISOString(),
    }),
    check: (x) => assert.equal(x.status, 'SKIPPED'),
  },
  {
    id: 'QA-EXIST-09',
    operation: 'post_medication_logs_logId_ack',
    allowed: members,
    schema: 'Dose',
    method: 'POST',
    path: (f) => doseResource(f) + '/ack',
    body: () => ({ status: 'TAKEN', actedAt: new Date().toISOString() }),
    check: (x) => assert.equal(x.status, 'TAKEN'),
  },
  {
    id: 'QA-EXIST-10',
    operation: 'post_groups_groupId_emergency_notes',
    allowed: managers,
    schema: 'Timeline',
    method: 'POST',
    path: (f) => '/groups/' + f.group + '/emergency-notes',
    body: () => ({ text: 'Fictional emergency coordination note' }),
    status: 201,
    unversioned: true,
    check: async (x, f) => {
      assert.equal(x.entryType, 'EMERGENCY_NOTE');
      assert.equal(await db.collection('emergency_notes').countDocuments({ groupId: f.group }), 1);
    },
  },
  {
    id: 'QA-EXIST-11',
    operation: 'patch_tasks_taskId_checklist',
    allowed: assignees,
    ownerOnly: true,
    setup: ownerSetup,
    schema: 'Task',
    method: 'PATCH',
    path: (f) => '/tasks/' + f.task + '/checklist',
    body: (f) => ({
      assignmentVersion: 1,
      items: [{ id: String(f.check), isDone: true }],
      clientOccurredAt: new Date().toISOString(),
    }),
    check: (x) => {
      assert.equal(x.checklist[0].isDone, true);
      assert.equal(x.executionStatus, 'IN_PROGRESS');
    },
  },
];
for (const entry of mutationCoverage) {
  test(
    entry.id + ' ' + entry.operation + ' role, ownership, denied side effects and exact replay',
    async () => {
      const unrelated = await fixture(db);
      for (const role of entry.allowed) {
        const f = await fixture(db);
        f.actors.recipient = await addRecipient(f);
        if (entry.setup) await entry.setup(f, role);
        const path = entry.path(f),
          opts = {
            method: entry.method,
            body: entry.body(f),
            key: randomUUID(),
            ...(entry.unversioned ? {} : { version: entry.version ?? 1 }),
          };
        const deniedRoles = members.filter((x) =>
          entry.ownerOnly ? x !== role : !entry.allowed.includes(x),
        );
        const before = await scopeState(f);
        for (const forbidden of [...deniedRoles.map((x) => f.actors[x]), unrelated.actors.admin]) {
          denied(await call(path, forbidden, opts), 403);
          assert.deepEqual(
            await scopeState(f),
            before,
            'Denied write changed persisted group scope',
          );
        }
        if (!entry.unversioned) {
          denied(
            await call(path, f.actors[role], {
              ...opts,
              version: opts.version + 100,
              key: randomUUID(),
            }),
            409,
            'VERSION_CONFLICT',
          );
          assert.deepEqual(
            await scopeState(f),
            before,
            'Stale write changed persisted group scope',
          );
        }
        const prior = await groupCounts(f.group);
        const result = ok(
          await call(path, f.actors[role], opts),
          entry.status ?? 200,
          entry.schema,
        );
        if (!entry.unversioned) assert.equal(result.version, opts.version + 1);
        await entry.check(result, f, role);
        assert.deepEqual(
          await groupCounts(f.group),
          prior.map((x) => x + 1),
        );
        const committed = await scopeState(f, false);
        const replay = ok(
          await call(path, f.actors[role], opts),
          entry.status ?? 200,
          entry.schema,
        );
        assert.deepEqual(replay, result);
        assert.deepEqual(
          await scopeState(f, false),
          committed,
          'Replay must not create another mutation',
        );
        // Same key after removal of membership must not disclose the prior result.
        if (role !== 'admin') {
          await db
            .collection('group_memberships')
            .updateOne(
              { groupId: f.group, userId: f.actors[role].userId },
              { $set: { removedAt: new Date() }, $inc: { version: 1 } },
            );
          await db
            .collection('care_groups')
            .updateOne({ _id: f.group }, { $inc: { membershipVersion: 1, activeMemberCount: -1 } });
          const revoked = await scopeState(f);
          denied(await call(path, f.actors[role], opts), 403, 'NOT_GROUP_MEMBER');
          assert.deepEqual(await scopeState(f), revoked);
        }
      }
    },
  );
}
for (const collection of [
  'emergency_notes',
  'timeline_entries',
  'audit_logs',
  'outbox_events',
  'idempotency_records',
]) {
  test(
    'QA-TX-EMERGENCY ' + collection + ' rejection rolls back note, timeline and exact retry',
    async () => {
      const f = await fixture(db),
        path = '/groups/' + f.group + '/emergency-notes';
      const opts = { method: 'POST', body: { text: 'Fictional rollback note' }, key: randomUUID() };
      const before = await scopeState(f);
      await faultFor(collection, f.group, async () => {
        denied(await call(path, f.actors.admin, opts), 503);
        assert.deepEqual(await scopeState(f), before);
      });
      const created = ok(await call(path, f.actors.admin, opts), 201, 'Timeline');
      const note = await db.collection('emergency_notes').findOne({ groupId: f.group });
      assert.ok(note);
      assert.equal(String(note._id), created.referenceId);
      assert.equal(await db.collection('timeline_entries').countDocuments({ groupId: f.group }), 1);
      assert.deepEqual(await groupCounts(f.group), [1, 1, 1]);
      const committed = await scopeState(f, false);
      assert.deepEqual(ok(await call(path, f.actors.admin, opts), 201, 'Timeline'), created);
      assert.deepEqual(await scopeState(f, false), committed);
    },
  );
}

// ---- Invitation rules of REST 2.23.0 (UI/UX step 16) ----

const inviteBody = (body) => ({
  method: 'POST',
  body: { relationLabel: 'Synthetic invitation', maxUses: 1, ...body },
});
const acceptBody = (token) => ({ method: 'POST', body: { token } });

test('QA-BIZ-14 a code without an address asks for approval even for one use', async () => {
  const f = await fixture(db),
    other = await fixture(db);
  const { admin, outsider } = f.actors;
  const path = '/groups/' + f.group;
  const created = ok(
    await call(path + '/invites', admin, inviteBody({ role: 'FAMILY_MEMBER' })),
    201,
    'InviteCreated',
  );
  assert.equal(created.invite.needsApproval, true);
  assert.equal(created.invite.maxUses, 1);
  assert.equal(Object.hasOwn(created.invite, 'email'), false);
  assert.equal(created.invites.length, 1);
  assert.equal(created.invites[0].token, created.token);
  assert.equal(created.invites[0].invite.id, created.invite.id);
  // No address, so no email and no delivery outcome.
  assert.equal(Object.hasOwn(created.invites[0], 'delivery'), false);
  const stored = await db.collection('group_invites').findOne({ _id: oid(created.invite.id) });
  assert.equal(Object.hasOwn(stored, 'intendedIdentifierHash'), false);
  assert.equal(Object.hasOwn(stored, 'intendedEmailEncrypted'), false);

  // Anyone holding the code can ask; nobody is in until an administrator says so.
  const first = ok(
    await call('/invites/accept', outsider, acceptBody(created.token)),
    202,
    'Redemption',
  );
  assert.equal(first.status, 'PENDING_APPROVAL');
  denied(await call(path + '/snapshot', outsider), 403);
  const second = ok(
    await call('/invites/accept', other.actors.outsider, acceptBody(created.token)),
    202,
    'Redemption',
  );
  assert.equal(second.status, 'PENDING_APPROVAL');
  assert.equal(
    (await db.collection('group_invites').findOne({ _id: oid(created.invite.id) })).usedCount,
    0,
  );

  // One use: the first approval takes it; the second request can only be rejected.
  const decide = (r, approve) =>
    call(path + '/redemptions/' + r.id + '/decision', admin, {
      method: 'POST',
      version: r.version,
      body: { approve },
    });
  assert.equal(ok(await decide(first, true), 200, 'Redemption').status, 'APPROVED');
  assert.equal((await call(path + '/snapshot', outsider)).status, 200);
  denied(await decide(second, true), 409, 'INVITE_USED');
  assert.equal(
    await db
      .collection('group_memberships')
      .countDocuments({ groupId: f.group, userId: other.actors.outsider.userId }),
    0,
  );
  assert.equal(ok(await decide(second, false), 200, 'Redemption').status, 'REJECTED');
  denied(await call(path + '/snapshot', other.actors.outsider), 403);
  const used = await db.collection('group_invites').findOne({ _id: oid(created.invite.id) });
  assert.equal(used.usedCount, 1);
  assert.equal(used.status, 'ACCEPTED');
});

test('QA-BIZ-15 inviting several addresses issues one bound invitation each, joined without approval', async () => {
  const f = await fixture(db),
    a = await fixture(db),
    b = await fixture(db);
  const { admin } = f.actors;
  const path = '/groups/' + f.group;
  const forA = a.actors.outsider,
    forB = b.actors.outsider;
  const created = ok(
    await call(
      path + '/invites',
      admin,
      // Addresses are normalized: case does not make two people.
      inviteBody({ role: 'CAREGIVER', emails: [forA.email, forB.email.toUpperCase()] }),
    ),
    201,
    'InviteCreated',
  );
  assert.equal(created.invites.length, 2);
  assert.deepEqual(
    created.invites.map((x) => x.invite.email),
    [forA.email, forB.email],
  );
  assert.equal(new Set(created.invites.map((x) => x.token)).size, 2);
  assert.equal(new Set(created.invites.map((x) => x.invite.id)).size, 2);
  assert.equal(created.invite.id, created.invites[0].invite.id);
  assert.equal(created.token, created.invites[0].token);
  for (const x of created.invites) {
    assert.equal(x.invite.needsApproval, false);
    assert.equal(x.invite.maxUses, 1);
    // QA runs have no email provider: the answer says so for each address.
    assert.equal(x.delivery, 'EMAIL_UNAVAILABLE');
  }

  // At rest the address is encrypted; the keyed hash decides who may use the invitation.
  const rows = await db
    .collection('group_invites')
    .find({ groupId: f.group })
    .sort({ _id: 1 })
    .toArray();
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.equal(typeof row.intendedEmailEncrypted, 'string');
    assert.equal(typeof row.intendedIdentifierHash, 'string');
    const raw = JSON.stringify(row);
    assert.equal(raw.includes(forA.email) || raw.includes(forB.email), false);
  }
  // The administrators' list shows each address in full; it still carries no code.
  const list = ok(await call(path + '/invites', admin), 200, 'InvitePage');
  assert.deepEqual(list.items.map((i) => i.email).sort(), [forA.email, forB.email].sort());
  for (const x of created.invites) assert.equal(JSON.stringify(list).includes(x.token), false);
  await rejectActors(path + '/invites', [f.actors.family, f.actors.caregiver, forA]);

  // Each invitation works for its own address only, and joins at once.
  const [inviteA, inviteB] = created.invites;
  denied(await call('/invites/accept', forB, acceptBody(inviteA.token)), 404, 'INVITE_NOT_FOUND');
  denied(
    await call('/invites/accept', f.actors.outsider, acceptBody(inviteA.token)),
    404,
    'INVITE_NOT_FOUND',
  );
  const joined = ok(
    await call('/invites/accept', forA, acceptBody(inviteA.token)),
    202,
    'Redemption',
  );
  assert.equal(joined.status, 'APPROVED');
  assert.equal((await call(path + '/snapshot', forA)).status, 200);
  const other = await db.collection('group_invites').findOne({ _id: oid(inviteB.invite.id) });
  assert.equal(other.status, 'PENDING');
  assert.equal(other.usedCount, 0);
  // The address stays with a used invitation, so the list keeps saying who it was for.
  const after = ok(await call(path + '/invites', admin), 200, 'InvitePage');
  assert.equal(after.items.find((i) => i.id === inviteA.invite.id).email, forA.email);
  assert.equal(after.items.find((i) => i.id === inviteA.invite.id).status, 'ACCEPTED');

  // All or none: a request with one unusable part creates nothing.
  const count = () => db.collection('group_invites').countDocuments({ groupId: f.group });
  const before = await count();
  const spare = f.actors.outsider.email;
  denied(
    await call(
      path + '/invites',
      admin,
      inviteBody({ role: 'CAREGIVER', emails: [spare, 'someone@not-invited.example'] }),
    ),
    422,
    'SYNTHETIC_IDENTIFIER_REQUIRED',
  );
  denied(
    await call(path + '/invites', admin, inviteBody({ role: 'CAREGIVER', emails: [spare, spare] })),
    422,
    'VALIDATION_FAILED',
  );
  denied(
    await call(
      path + '/invites',
      admin,
      inviteBody({ role: 'CAREGIVER', maxUses: 2, emails: [spare] }),
    ),
    422,
    'VALIDATION_FAILED',
  );
  denied(
    await call(
      path + '/invites',
      admin,
      inviteBody({ role: 'CAREGIVER', emails: [spare], intendedIdentifier: spare }),
    ),
    422,
    'VALIDATION_FAILED',
  );
  assert.equal(await count(), before);
});

test('QA-BIZ-16 a circle takes one care receiver: a member, a pending invitation, or a creator who is the receiver', async () => {
  const f = await fixture(db),
    other = await fixture(db);
  const { admin, family, outsider } = f.actors;
  const path = '/groups/' + f.group;
  const invite = (body) => call(path + '/invites', admin, inviteBody(body));
  const toReceiver = (group, actor, member, version = 1) =>
    call('/groups/' + group + '/members/' + member.userId, actor, {
      method: 'PATCH',
      version,
      body: { role: 'CARE_RECIPIENT', relationLabel: 'Synthetic receiver' },
    });

  // A care receiver invitation is for one person.
  denied(await invite({ role: 'CARE_RECIPIENT', maxUses: 2 }), 422, 'VALIDATION_FAILED');
  denied(
    await invite({ role: 'CARE_RECIPIENT', emails: [outsider.email, other.actors.outsider.email] }),
    422,
    'VALIDATION_FAILED',
  );

  // A pending invitation takes the place: no second one, and no role change into it.
  const first = ok(await invite({ role: 'CARE_RECIPIENT' }), 201, 'InviteCreated');
  denied(await invite({ role: 'CARE_RECIPIENT' }), 409, 'CARE_RECIPIENT_EXISTS');
  denied(
    await invite({ role: 'CARE_RECIPIENT', emails: [other.actors.outsider.email] }),
    409,
    'CARE_RECIPIENT_EXISTS',
  );
  denied(await toReceiver(f.group, admin, family), 409, 'CARE_RECIPIENT_EXISTS');
  // Other roles are not affected.
  ok(await invite({ role: 'FAMILY_MEMBER' }), 201, 'InviteCreated');

  // Revoking it, or letting it expire, opens the place again.
  assert.equal(
    (
      await call(path + '/invites/' + first.invite.id, admin, {
        method: 'DELETE',
        version: first.invite.version,
      })
    ).status,
    204,
  );
  const second = ok(await invite({ role: 'CARE_RECIPIENT' }), 201, 'InviteCreated');
  await db
    .collection('group_invites')
    .updateOne(
      { _id: oid(second.invite.id) },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
  const third = ok(await invite({ role: 'CARE_RECIPIENT' }), 201, 'InviteCreated');

  // Using the invitation is not blocked by the invitation itself.
  const request = ok(
    await call('/invites/accept', outsider, acceptBody(third.token)),
    202,
    'Redemption',
  );
  assert.equal(request.status, 'PENDING_APPROVAL');
  const approved = ok(
    await call(path + '/redemptions/' + request.id + '/decision', admin, {
      method: 'POST',
      version: request.version,
      body: { approve: true },
    }),
    200,
    'Redemption',
  );
  assert.equal(approved.status, 'APPROVED');
  const receivers = () =>
    db
      .collection('group_memberships')
      .countDocuments({ groupId: f.group, role: 'CARE_RECIPIENT', removedAt: null });
  assert.equal(await receivers(), 1);

  // Now a member holds the place.
  denied(await invite({ role: 'CARE_RECIPIENT' }), 409, 'CARE_RECIPIENT_EXISTS');
  denied(await toReceiver(f.group, admin, family), 409, 'CARE_RECIPIENT_EXISTS');
  assert.equal(await receivers(), 1);

  // When the care receiver is removed, someone else can take the place.
  const receiver = await db
    .collection('group_memberships')
    .findOne({ groupId: f.group, userId: outsider.userId });
  assert.equal(
    (
      await call(path + '/members/' + outsider.userId, admin, {
        method: 'DELETE',
        version: receiver.version,
      })
    ).status,
    204,
  );
  assert.equal(ok(await toReceiver(f.group, admin, family), 200, 'Member').role, 'CARE_RECIPIENT');
  assert.equal(await receivers(), 1);

  // A creator who said "I am the person receiving care" is the circle's care receiver.
  const mine = '/groups/' + other.group;
  await db
    .collection('consent_records')
    .updateOne({ groupId: other.group }, { $set: { authorityType: 'SELF' } });
  denied(
    await call(mine + '/invites', other.actors.admin, inviteBody({ role: 'CARE_RECIPIENT' })),
    409,
    'CARE_RECIPIENT_EXISTS',
  );
  denied(
    await toReceiver(other.group, other.actors.admin, other.actors.family),
    409,
    'CARE_RECIPIENT_EXISTS',
  );
  ok(
    await call(mine + '/invites', other.actors.admin, inviteBody({ role: 'CAREGIVER' })),
    201,
    'InviteCreated',
  );
  assert.equal(
    await db
      .collection('group_invites')
      .countDocuments({ groupId: other.group, role: 'CARE_RECIPIENT' }),
    0,
  );
});

test('QA-BIZ-17 two simultaneous approvals on a care receiver code admit one person', async () => {
  const f = await fixture(db),
    other = await fixture(db);
  const { admin } = f.actors;
  const path = '/groups/' + f.group;
  const created = ok(
    await call(path + '/invites', admin, inviteBody({ role: 'CARE_RECIPIENT' })),
    201,
    'InviteCreated',
  );
  const people = [f.actors.outsider, other.actors.outsider];
  const requests = [];
  for (const person of people)
    requests.push(
      ok(await call('/invites/accept', person, acceptBody(created.token)), 202, 'Redemption'),
    );
  const results = await Promise.all(
    requests.map((r) =>
      call(path + '/redemptions/' + r.id + '/decision', admin, {
        method: 'POST',
        version: r.version,
        body: { approve: true },
      }),
    ),
  );
  assert.deepEqual(results.map((x) => x.status).sort(), [200, 409]);
  const winner = results.findIndex((x) => x.status === 200),
    loser = 1 - winner;
  assert.equal(output('Redemption', results[winner].data).status, 'APPROVED');
  // The second approval finds the place taken, whichever of the two checks sees it first.
  assert.ok(
    ['CARE_RECIPIENT_EXISTS', 'INVITE_USED'].includes(results[loser].data.error.code),
    results[loser].data.error.code,
  );
  const members = db.collection('group_memberships');
  assert.equal(
    await members.countDocuments({ groupId: f.group, role: 'CARE_RECIPIENT', removedAt: null }),
    1,
  );
  assert.equal(
    await members.countDocuments({
      groupId: f.group,
      userId: people[winner].userId,
      removedAt: null,
    }),
    1,
  );
  assert.equal(await members.countDocuments({ groupId: f.group, userId: people[loser].userId }), 0);
  assert.equal(
    (await db.collection('invite_redemptions').findOne({ _id: oid(requests[loser].id) })).status,
    'PENDING_APPROVAL',
  );
  assert.equal(
    (await db.collection('group_invites').findOne({ _id: oid(created.invite.id) })).usedCount,
    1,
  );
  denied(await call(path + '/snapshot', people[loser]), 403);
});
