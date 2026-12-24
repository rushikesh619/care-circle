import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { once } from 'node:events';
import mongoose from 'mongoose';
import { fixture, qaDatabase, baseUrl, expectedDatabase } from './fixtures.mjs';
import { output } from '../server/contracts.mts';
import { publishOutbox } from '../server/outbox.mts';

const exec = promisify(execFile);
let db, run, env;
const children = new Set();
async function port() {
  const socket = createServer();
  await new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', resolve);
  });
  const value = socket.address().port;
  await new Promise((resolve, reject) => socket.close((err) => (err ? reject(err) : resolve())));
  return value;
}
async function eventually(fn, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await fn()) return;
    await delay(250);
  }
  throw new Error('Isolated API readiness deadline exceeded');
}
async function startApi(p = undefined) {
  p ??= await port();
  const url = 'http://127.0.0.1:' + p;
  const child = spawn(process.execPath, ['server/index.mjs'], {
    env: { ...env, PORT: String(p), QA_BASE_URL: url },
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  children.add(child);
  child.on('error', () => {});
  await eventually(async () => {
    if (child.exitCode !== null || child.signalCode !== null)
      throw new Error('Recovery API exited');
    try {
      const r = await fetch(url + '/health/live', {
        signal: AbortSignal.timeout(1000),
        redirect: 'error',
      });
      return (
        r.ok &&
        r.headers.get('x-carecircle-qa-run') === run &&
        (await r.json()).stage === 'synthetic-qa'
      );
    } catch {
      return false;
    }
  });
  return { child, url, port: p };
}
async function stopApi(child) {
  if (child.exitCode === null && child.signalCode === null && child.pid) {
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
  }
  children.delete(child);
}
async function call(node, path, actor, { method = 'GET', body, version, key = randomUUID() } = {}) {
  const r = await fetch(node.url + '/api/v2' + path, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
    headers: {
      Origin: node.url,
      Authorization: 'Bearer ' + actor.token,
      ...(method === 'GET' ? {} : { 'Idempotency-Key': key }),
      ...(version === undefined ? {} : { 'If-Match': '"' + version + '"' }),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = r.status === 204 ? null : await r.json();
  if (r.status >= 400) output('Error', data);
  return { status: r.status, data };
}
function ok(r, status, schema) {
  assert.equal(r.status, status);
  return output(schema, r.data);
}
async function worker(groupId, expected = 0) {
  let status = 0;
  try {
    await exec(process.execPath, ['server/reconcile.mjs'], {
      env: { ...env, QA_WORKER_GROUP: String(groupId) },
      timeout: 90000,
      maxBuffer: 1024 * 1024,
    });
  } catch (e) {
    if (typeof e.code !== 'number') throw new Error('Recovery worker did not exit normally');
    status = e.code;
  }
  assert.equal(status, expected);
}
const taskPath = (f) => '/tasks/' + f.task + '/checklist/' + f.check;
const mutation = (version, isDone, key = randomUUID()) => ({
  method: 'PATCH',
  version,
  key,
  body: { assignmentVersion: 1, isDone, clientOccurredAt: new Date().toISOString() },
});
before(async () => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(process.env.CARE_CIRCLE_STAGE, 'synthetic-qa');
  const oldRun = process.env.CARE_CIRCLE_QA_RUN;
  assert.match(oldRun, /^[a-f0-9]{32}$/);
  const health = await fetch(baseUrl() + '/health/live', {
    signal: AbortSignal.timeout(2000),
    redirect: 'error',
  });
  assert.equal(health.headers.get('x-carecircle-qa-run'), oldRun);
  const match =
    /^mongodb:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/carecircle_qa_([a-f0-9]{32})\?replicaSet=qa&directConnection=true$/.exec(
      process.env.MONGO_URI,
    );
  const real = process.env.QA_INFRA_MODE === 'real';
  if (!real) assert.ok(match && match[2] === oldRun);
  run = real ? oldRun : randomBytes(16).toString('hex');
  // Separate scratch database on the same disposable local replica. No changes to the main suite's data.
  process.env.CARE_CIRCLE_QA_RUN = run;
  if (!real)
    process.env.MONGO_URI =
      'mongodb://127.0.0.1:' +
      match[1] +
      '/carecircle_qa_' +
      run +
      '?replicaSet=qa&directConnection=true';
  process.env.VAULT_ENABLED = 'false';
  process.env.VAULT_CLEANUP_ENABLED = 'false';
  delete process.env.QA_VAULT_HTTP;
  env = { ...process.env };
  db = await qaDatabase();
  assert.equal(db.databaseName, expectedDatabase());
});
after(async () => {
  try {
    for (const child of children) await stopApi(child);
    if (db) {
      assert.equal(db.databaseName, expectedDatabase());
      if (process.env.QA_INFRA_MODE !== 'real') await db.dropDatabase();
    }
  } finally {
    await mongoose.disconnect();
  }
});

test('QA-DR-03 two real API processes, abrupt stop, exact replay and revocation across nodes', async (t) => {
  const f = await fixture(db),
    actor = f.actors.caregiver;
  let a = await startApi();
  const b = await startApi();
  try {
    const opts = mutation(1, true);
    const initial = ok(await call(a, taskPath(f), actor, opts), 200, 'Task');
    assert.equal(initial.version, 2);
    const started = performance.now();
    await stopApi(a.child);
    const replay = ok(await call(b, taskPath(f), actor, opts), 200, 'Task');
    assert.equal(replay.version, 2);
    assert.equal(replay.checklist[0].isDone, true);
    t.diagnostic('API_FAILOVER_REPLAY_MS ' + Math.round(performance.now() - started));
    assert.equal(
      await db
        .collection('idempotency_records')
        .countDocuments({ groupId: f.group, key: opts.key }),
      1,
    );
    a = await startApi(a.port);
    assert.equal(ok(await call(a, '/tasks/' + f.task, actor), 200, 'Task').version, 2);
    const competitors = await Promise.all([
      call(a, taskPath(f), actor, mutation(2, false)),
      call(b, taskPath(f), actor, mutation(2, false)),
    ]);
    assert.deepEqual(competitors.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await db.collection('tasks').findOne({ _id: f.task })).version, 3);
    assert.equal(
      (
        await call(b, '/groups/' + f.group + '/members/' + actor.userId, f.actors.admin, {
          method: 'DELETE',
          version: 1,
        })
      ).status,
      204,
    );
    for (const node of [a, b]) {
      assert.equal((await call(node, '/groups/' + f.group + '/snapshot', actor)).status, 403);
      assert.equal((await call(node, taskPath(f), actor, opts)).status, 403);
    }
  } finally {
    await stopApi(a.child);
    await stopApi(b.child);
  }
});

test('QA-WORKER-01 reminder transaction fault, missed deadline, audience and concurrent reconciliation', async () => {
  const f = await fixture(db);
  const doses = db.collection('medication_logs'),
    notifications = db.collection('notifications');
  await doses.updateOne({ _id: f.dose }, { $set: { scheduledAt: new Date(Date.now() - 60000) } });
  const info = await db.listCollections({ name: 'notifications' }).next();
  assert.ok(info);
  const previous = info.options ?? {};
  await db.command({
    collMod: 'notifications',
    validator: { groupId: { $ne: f.group } },
    validationAction: 'error',
    validationLevel: 'strict',
  });
  try {
    await worker(f.group, 1);
    const dose = await doses.findOne({ _id: f.dose });
    assert.equal(dose.status, 'SCHEDULED');
    assert.equal(dose.reminderState, 'PENDING');
    assert.equal(dose.version, 1);
    assert.equal(await notifications.countDocuments({ sourceId: f.dose }), 0);
  } finally {
    await db.command({
      collMod: 'notifications',
      validator: previous.validator ?? {},
      validationAction: previous.validationAction ?? 'error',
      validationLevel: previous.validationLevel ?? 'strict',
    });
  }
  await doses.updateOne(
    { _id: f.dose },
    { $set: { scheduledAt: new Date(Date.now() - 46 * 60000) } },
  );
  await Promise.all([worker(f.group), worker(f.group)]);
  const missed = await doses.findOne({ _id: f.dose });
  assert.equal(missed.status, 'MISSED');
  assert.equal(missed.version, 2);
  const alerts = await notifications
    .find({ sourceId: f.dose, type: 'DOSE_MISSED_ALERT' })
    .toArray();
  assert.deepEqual(
    alerts.map((n) => String(n.userId)).sort(),
    [String(f.actors.admin.userId), String(f.actors.family.userId)].sort(),
  );
  assert.equal(
    await db.collection('dose_history').countDocuments({ logId: f.dose, newStatus: 'MISSED' }),
    1,
  );
  await worker(f.group);
  assert.equal(
    await notifications.countDocuments({ sourceId: f.dose, type: 'DOSE_MISSED_ALERT' }),
    2,
  );
  assert.equal(
    await db.collection('dose_history').countDocuments({ logId: f.dose, newStatus: 'MISSED' }),
    1,
  );
  const api = await startApi();
  try {
    const inbox = ok(await call(api, '/notifications', f.actors.admin), 200, 'NotificationPage');
    const adminRow = alerts.find((n) => String(n.userId) === String(f.actors.admin.userId));
    const familyRow = alerts.find((n) => String(n.userId) === String(f.actors.family.userId));
    assert.ok(adminRow && familyRow);
    const alert = inbox.items.find((x) => x.id === String(adminRow._id));
    assert.ok(alert, 'Persisted administrator alert must appear in the public inbox');
    assert.equal(alert.type, 'DOSE_MISSED_ALERT');
    assert.equal(alert.groupId, String(f.group));
    assert.equal(alert.state, 'UNREAD');
    assert.equal(alert.priority, 'HIGH');
    assert.equal(Object.hasOwn(alert, 'sourceId'), false);
    assert.equal(Object.hasOwn(alert, 'userId'), false);
    const family = ok(await call(api, '/notifications', f.actors.family), 200, 'NotificationPage');
    assert.ok(
      family.items.some(
        (x) =>
          x.id === String(familyRow._id) &&
          x.type === 'DOSE_MISSED_ALERT' &&
          x.groupId === String(f.group),
      ),
    );
    const caregiver = ok(
      await call(api, '/notifications', f.actors.caregiver),
      200,
      'NotificationPage',
    );
    assert.equal(
      caregiver.items.some((x) => x.groupId === String(f.group) && x.type === 'DOSE_MISSED_ALERT'),
      false,
    );
    const denied = await call(api, '/notifications/' + alert.id + '/read', f.actors.caregiver, {
      method: 'POST',
      version: alert.version,
    });
    assert.equal(denied.status, 404);
    const read = ok(
      await call(api, '/notifications/' + alert.id + '/read', f.actors.admin, {
        method: 'POST',
        version: alert.version,
      }),
      200,
      'Notification',
    );
    assert.equal(read.id, alert.id);
    assert.equal(read.state, 'READ');
    assert.equal(Object.hasOwn(read, 'sourceId'), false);
    assert.equal((await notifications.findOne({ _id: adminRow._id })).state, 'READ');
    assert.equal((await notifications.findOne({ _id: familyRow._id })).state, 'UNREAD');
  } finally {
    await stopApi(api.child);
  }
});

test('QA-WORKER-02 concurrent slot generation is unique and stop prevents valid future slots', async () => {
  const f = await fixture(db);
  const meds = db.collection('medications'),
    doses = db.collection('medication_logs');
  await meds.updateOne(
    { _id: f.med },
    {
      $set: {
        frequencyType: 'INTERVAL_HOURS',
        intervalHours: 6,
        startAt: new Date(Date.now() + 2 * 3600000),
      },
      $unset: { fixedTimes: '', generationThrough: '' },
    },
  );
  // The fixture dose is historical test data, not one of the new recurring slots.
  await doses.updateOne({ _id: f.dose }, { $set: { activeSlot: false, status: 'TAKEN' } });
  await Promise.all([worker(f.group), worker(f.group)]);
  const filter = { medicationId: f.med, doseType: 'SCHEDULED', activeSlot: true };
  const slots = await doses.find(filter).toArray();
  assert.ok(slots.length >= 7);
  assert.equal(new Set(slots.map((x) => x.slotKey)).size, slots.length);
  for (const slot of slots) assert.equal(slot.slotKey, slot.scheduledAt.toISOString());
  await worker(f.group);
  assert.equal(await doses.countDocuments(filter), slots.length);
  const node = await startApi();
  try {
    const row = await meds.findOne({ _id: f.med });
    const stopped = ok(
      await call(node, '/medications/' + f.med + '/stop', f.actors.admin, {
        method: 'PATCH',
        version: row.version,
        body: { reason: 'Synthetic stop' },
      }),
      200,
      'Medication',
    );
    assert.equal(stopped.isActive, false);
    const count = await doses.countDocuments({ medicationId: f.med });
    await Promise.all([worker(f.group), worker(f.group)]);
    assert.equal(await doses.countDocuments({ medicationId: f.med }), count);
    assert.equal(await doses.countDocuments({ ...filter, status: 'SCHEDULED' }), 0);
  } finally {
    await stopApi(node.child);
  }
});

test('QA-WORKER-03 stale assignment alert is invisible after reassignment', async () => {
  const f = await fixture(db);
  const now = Date.now();
  await db.collection('tasks').updateOne(
    { _id: f.task },
    {
      $set: {
        scheduledAt: new Date(now + 3600000),
        reminderEligibleFrom: new Date(now - 7200000),
      },
    },
  );
  await Promise.all([worker(f.group), worker(f.group)]);
  const rows = await db
    .collection('notifications')
    .find({ sourceId: f.task, type: 'TASK_REMINDER_2H' })
    .toArray();
  assert.equal(rows.length, 1);
  assert.equal(String(rows[0].userId), String(f.actors.caregiver.userId));
  const node = await startApi();
  try {
    const actor = f.actors.caregiver;
    const before = ok(await call(node, '/notifications', actor), 200, 'NotificationPage');
    assert.ok(before.items.some((x) => x.id === String(rows[0]._id)));
    const current = await db.collection('tasks').findOne({ _id: f.task });
    const changed = ok(
      await call(node, '/tasks/' + f.task + '/assign', f.actors.admin, {
        method: 'PATCH',
        version: current.version,
        body: { assigneeId: String(f.actors.family.userId), reason: 'Synthetic reassignment' },
      }),
      200,
      'Task',
    );
    assert.equal(changed.assignmentVersion, current.assignmentVersion + 1);
    const after = ok(await call(node, '/notifications', actor), 200, 'NotificationPage');
    assert.equal(
      after.items.some((x) => x.id === String(rows[0]._id)),
      false,
    );
    const stale = await call(node, '/notifications/' + rows[0]._id + '/read', actor, {
      method: 'POST',
      version: rows[0].version,
    });
    assert.equal(stale.status, 404);
  } finally {
    await stopApi(node.child);
  }
});

test('QA-WORKER-04 acknowledgment competing with missed-dose worker preserves canonical state and resolves alerts', async () => {
  const f = await fixture(db);
  const doses = db.collection('medication_logs');
  await doses.updateOne(
    { _id: f.dose },
    { $set: { scheduledAt: new Date(Date.now() - 46 * 60000) } },
  );
  const node = await startApi();
  try {
    const path = '/medication-logs/' + f.dose + '/ack';
    const body = {
      status: 'TAKEN',
      actedAt: new Date().toISOString(),
      lateReason: 'Synthetic acknowledgment during reconciliation',
    };
    const [result] = await Promise.all([
      call(node, path, f.actors.caregiver, { method: 'POST', version: 1, body }),
      worker(f.group),
    ]);
    if (result.status === 409) {
      assert.equal(result.data.error.code, 'VERSION_CONFLICT');
      const current = await doses.findOne({ _id: f.dose });
      assert.equal(current.status, 'MISSED');
      assert.equal(current.version, 2);
      assert.equal(
        ok(
          await call(node, path, f.actors.caregiver, {
            method: 'POST',
            version: current.version,
            body,
          }),
          200,
          'Dose',
        ).status,
        'TAKEN',
      );
    } else {
      assert.equal(ok(result, 200, 'Dose').status, 'TAKEN');
    }
    await worker(f.group);
    const final = await doses.findOne({ _id: f.dose });
    assert.equal(final.status, 'TAKEN');
    assert.ok([2, 3].includes(final.version));
    const history = await db
      .collection('dose_history')
      .find({ logId: f.dose })
      .sort({ previousVersion: 1 })
      .toArray();
    assert.equal(history.length, final.version - 1);
    assert.equal(history.at(-1).newStatus, 'TAKEN');
    assert.equal(history.filter((x) => x.newStatus === 'TAKEN').length, 1);
    assert.equal(
      await db.collection('notifications').countDocuments({
        sourceId: f.dose,
        type: 'DOSE_MISSED_ALERT',
        state: { $ne: 'RESOLVED' },
      }),
      0,
    );
    const missed = history.some((x) => x.newStatus === 'MISSED');
    assert.equal(
      await db
        .collection('notifications')
        .countDocuments({ sourceId: f.dose, type: 'DOSE_MISSED_ALERT', state: 'RESOLVED' }),
      missed ? 2 : 0,
    );
  } finally {
    await stopApi(node.child);
  }
});

test('QA-DB-01 initialized infrastructure indexes enforce uniqueness, TTL definitions and indexed group task lookup', async () => {
  const f = await fixture(db);
  const expected = [
    ['group_memberships', { groupId: 1, userId: 1 }, { unique: true }],
    ['outbox_events', { eventId: 1 }, { unique: true }],
    ['outbox_events', { state: 1, nextAttemptAt: 1 }, {}],
    ['idempotency_records', { userId: 1, groupId: 1, operation: 1, key: 1 }, { unique: true }],
    ['idempotency_records', { expiresAt: 1 }, { expireAfterSeconds: 0 }],
    ['upload_sessions', { stagingKey: 1 }, { unique: true }],
    ['upload_sessions', { purgeAfter: 1 }, { expireAfterSeconds: 0 }],
    ['notifications', { userId: 1, dedupeKey: 1 }, { unique: true }],
    ['sync_signals', { userId: 1, groupId: 1 }, { unique: true }],
    ['handover_alert_receipts', { jobKey: 1 }, { unique: true }],
    [
      'medication_logs',
      { medicationId: 1, slotKey: 1 },
      { unique: true, partialFilterExpression: { doseType: 'SCHEDULED', activeSlot: true } },
    ],
  ];
  for (const [name, keys, options] of expected) {
    const indexes = await db.collection(name).indexes();
    const index = indexes.find((x) => JSON.stringify(x.key) === JSON.stringify(keys));
    assert.ok(index, 'Missing index on ' + name);
    for (const [key, value] of Object.entries(options)) assert.deepEqual(index[key], value);
  }
  const doses = db.collection('medication_logs');
  const { _id, ...copy } = await doses.findOne({ _id: f.dose });
  assert.ok(_id);
  await assert.rejects(doses.insertOne(copy), { code: 11000 });
  assert.equal(
    await doses.countDocuments({ medicationId: f.med, slotKey: copy.slotKey, activeSlot: true }),
    1,
  );
  const explain = await db
    .collection('tasks')
    .find({ groupId: f.group })
    .sort({ scheduledAt: -1, _id: -1 })
    .hint({ groupId: 1, scheduledAt: -1, _id: -1 })
    .explain('executionStats');
  assert.equal(explain.executionStats.nReturned, 1);
  assert.ok(
    JSON.stringify(explain.queryPlanner.winningPlan).includes('groupId_1_scheduledAt_-1__id_-1'),
  );
  assert.equal(explain.executionStats.totalDocsExamined, 1);
});

test('QA-SIGNAL-01 newest then oldest outbox invalidation preserves authoritative task state', async () => {
  const f = await fixture(db),
    actor = f.actors.caregiver;
  const node = await startApi();
  try {
    const statusPath = '/groups/' + f.group + '/sync-status';
    const events = db.collection('outbox_events');
    const initial = await call(node, statusPath, actor);
    assert.equal(initial.status, 200);
    assert.equal(initial.data.revision, null);
    assert.equal((await call(node, statusPath, f.actors.outsider)).status, 403);
    assert.equal(
      ok(await call(node, taskPath(f), actor, mutation(1, true)), 200, 'Task').version,
      2,
    );
    assert.equal(
      ok(await call(node, taskPath(f), actor, mutation(2, false)), 200, 'Task').version,
      3,
    );
    const rows = await events
      .find({ groupId: f.group, aggregateId: f.task, eventType: 'TASK_CHECKLIST_UPDATED' })
      .sort({ aggregateVersion: 1 })
      .toArray();
    assert.deepEqual(
      rows.map((x) => x.aggregateVersion),
      [2, 3],
    );
    const older = rows[0],
      newer = rows[1];
    await events.updateOne(
      { _id: older._id },
      { $set: { nextAttemptAt: new Date(Date.now() + 3600000) } },
    );
    await publishOutbox(db, 100, f.group);
    assert.equal((await events.findOne({ _id: newer._id })).state, 'PUBLISHED');
    assert.equal((await events.findOne({ _id: older._id })).state, 'PENDING');
    const latest = await call(node, statusPath, actor);
    assert.equal(latest.status, 200);
    assert.match(latest.data.revision, /^[a-f0-9-]{36}$/i);
    assert.deepEqual(Object.keys(latest.data).sort(), ['membershipVersion', 'revision']);
    const canonical = ok(await call(node, '/tasks/' + f.task, actor), 200, 'Task');
    assert.equal(canonical.version, 3);
    assert.equal(canonical.checklist[0].isDone, false);
    await events.updateOne(
      { _id: older._id },
      { $set: { nextAttemptAt: new Date(Date.now() - 1000) } },
    );
    await Promise.all([publishOutbox(db, 100, f.group), publishOutbox(db, 100, f.group)]);
    const finalEvent = await events.findOne({ _id: older._id });
    assert.equal(finalEvent.state, 'PUBLISHED');
    assert.equal(finalEvent.attempts, 1);
    const late = await call(node, statusPath, actor);
    assert.equal(late.status, 200);
    assert.notEqual(late.data.revision, latest.data.revision);
    assert.deepEqual(Object.keys(late.data).sort(), ['membershipVersion', 'revision']);
    const final = ok(await call(node, '/tasks/' + f.task, actor), 200, 'Task');
    assert.equal(final.version, 3);
    assert.equal(final.checklist[0].isDone, false);
    await publishOutbox(db, 100, f.group);
    assert.deepEqual((await call(node, statusPath, actor)).data, late.data);
    assert.equal(
      await db
        .collection('sync_signals')
        .countDocuments({ groupId: f.group, userId: actor.userId }),
      1,
    );
    assert.equal(
      await db
        .collection('sync_signals')
        .countDocuments({ groupId: f.group, userId: f.actors.outsider.userId }),
      0,
    );
  } finally {
    await stopApi(node.child);
  }
});

test('QA-SIGNAL-02 outbox signal write rollback, retry and membership revocation before publication', async () => {
  const f = await fixture(db),
    actor = f.actors.caregiver;
  const node = await startApi(),
    signals = db.collection('sync_signals'),
    events = db.collection('outbox_events');
  try {
    assert.equal(
      ok(await call(node, taskPath(f), actor, mutation(1, true)), 200, 'Task').version,
      2,
    );
    const event = await events.findOne({
      groupId: f.group,
      aggregateId: f.task,
      eventType: 'TASK_CHECKLIST_UPDATED',
      aggregateVersion: 2,
    });
    assert.ok(event);
    const info = await db.listCollections({ name: 'sync_signals' }).next();
    assert.ok(info);
    const previous = info.options ?? {};
    const before = Date.now();
    await db.command({
      collMod: 'sync_signals',
      validator: { groupId: { $ne: f.group } },
      validationAction: 'error',
      validationLevel: 'strict',
    });
    try {
      await publishOutbox(db, 100, f.group);
      const failed = await events.findOne({ _id: event._id });
      assert.equal(failed.state, 'PENDING');
      assert.equal(failed.attempts, 1);
      assert.ok(+failed.nextAttemptAt > before);
      assert.equal(await signals.countDocuments({ groupId: f.group }), 0);
    } finally {
      await db.command({
        collMod: 'sync_signals',
        validator: previous.validator ?? {},
        validationAction: previous.validationAction ?? 'error',
        validationLevel: previous.validationLevel ?? 'strict',
      });
    }
    assert.equal(
      (
        await call(node, '/groups/' + f.group + '/members/' + actor.userId, f.actors.admin, {
          method: 'DELETE',
          version: 1,
        })
      ).status,
      204,
    );
    await events.updateOne(
      { _id: event._id },
      { $set: { nextAttemptAt: new Date(Date.now() - 1000) } },
    );
    await Promise.all([publishOutbox(db, 100, f.group), publishOutbox(db, 100, f.group)]);
    const recovered = await events.findOne({ _id: event._id });
    assert.equal(recovered.state, 'PUBLISHED');
    assert.equal(recovered.attempts, 2);
    assert.equal(recovered.publishOutcome, 'SIGNALS_MATERIALIZED');
    assert.equal(recovered.recipientCount, 2);
    assert.equal(await signals.countDocuments({ groupId: f.group, userId: actor.userId }), 0);
    assert.equal(
      await signals.countDocuments({ groupId: f.group, userId: f.actors.admin.userId }),
      1,
    );
    assert.equal(
      await signals.countDocuments({ groupId: f.group, userId: f.actors.family.userId }),
      1,
    );
    for (const suffix of ['/sync-status', '/snapshot']) {
      assert.equal((await call(node, '/groups/' + f.group + suffix, actor)).status, 403);
    }
    const prior = await signals.find({ groupId: f.group }).sort({ userId: 1 }).toArray();
    await publishOutbox(db, 100, f.group);
    assert.deepEqual(await signals.find({ groupId: f.group }).sort({ userId: 1 }).toArray(), prior);
  } finally {
    await stopApi(node.child);
  }
});
