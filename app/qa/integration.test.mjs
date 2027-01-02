import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { DateTime } from 'luxon';
import { output } from '../server/contracts.mts';
import { tx } from '../server/db.mts';
import { publishOutbox } from '../server/outbox.mts';
import { seal, totp } from '../server/identity.mts';
import { loadKeyring } from '../server/keys.mts';
import { deliverNotificationEmails } from '../server/notification-email.mts';
import { EmailDeliveryError } from '../server/email.mts';
import { parsePilotAllowlist } from '../server/pilot-identifiers.mts';
import { snapshotWindow } from '../server/snapshot-window.mts';
import { qaDatabase, fixture, baseUrl } from './fixtures.mjs';
import { SAMPLE_PICTURE, WIDE_PICTURE } from './sample-picture.mjs';

let db;
before(async () => {
  db = await qaDatabase();
});
after(async () => {
  await mongoose.disconnect();
});

async function api(path, { token, method = 'GET', body, key, version, headers = {} } = {}) {
  const response = await fetch(baseUrl() + '/api/v2' + path, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: {
      Origin: baseUrl(),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
      ...(version ? { 'If-Match': '"' + version + '"' } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (response.status >= 400) output('Error', data);
  return { status: response.status, data, headers: response.headers };
}
function success(r, schema, status = 200) {
  assert.equal(r.status, status);
  return output(schema, r.data);
}
const take = () => ({ status: 'TAKEN', actedAt: new Date().toISOString() });
const mutation = (token, body, key = randomUUID(), version = 1) => ({
  token,
  method: 'POST',
  body,
  key,
  version,
});
const ack = (f, options) => api('/medication-logs/' + f.dose + '/ack', options);
const oid = (value) => new mongoose.Types.ObjectId(value);

test('API health, headers, authentication and cross-group access', async () => {
  const f = await fixture(db);
  const health = await fetch(baseUrl() + '/health/live');
  assert.equal((await health.json()).stage, 'synthetic-qa');
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(health.headers.get('cache-control'), 'no-store');
  assert.equal((await api('/groups')).status, 401);
  assert.equal((await api('/groups', { token: 'invalid' })).status, 401);
  const g = '/groups/' + f.group;
  const snapshot = success(await api(g + '/snapshot', f.actors.caregiver), 'Snapshot');
  assert.equal(snapshot.group.id, String(f.group));
  assert.equal(snapshot.tasks.length, 1);
  // The snapshot holds the open handovers planned for today and the six days after it on the
  // care circle's clock, whatever the weekday. One planned later is not held yet, and a
  // cancelled one is not held at all.
  const planned = await db.collection('tasks').findOne({ _id: f.task });
  const reach = +snapshotWindow(DateTime.now().setZone('Asia/Kolkata')).handoversBefore;
  const copy = (patch) => ({
    ...planned,
    _id: new mongoose.Types.ObjectId(),
    checklist: [],
    ...patch,
  });
  const inside = copy({ scheduledAt: new Date(reach - 3600000) }),
    later = copy({ scheduledAt: new Date(reach + 3600000) }),
    cancelled = copy({ scheduledAt: new Date(reach - 7200000), executionStatus: 'CANCELLED' });
  await db.collection('tasks').insertMany([inside, later, cancelled]);
  const held = success(await api(g + '/snapshot', f.actors.caregiver), 'Snapshot');
  assert.deepEqual(held.tasks.map((t) => t.id).sort(), [String(f.task), String(inside._id)].sort());
  assert.equal((await api(g + '/snapshot', f.actors.outsider)).status, 403);
  assert.equal((await api('/tasks/' + f.task, f.actors.outsider)).status, 403);
  assert.equal((await api(g + '/sync-status', f.actors.outsider)).status, 403);
  await db
    .collection('group_memberships')
    .updateOne(
      { groupId: f.group, userId: f.actors.caregiver.userId },
      { $set: { removedAt: new Date() } },
    );
  assert.equal((await api(g + '/snapshot', f.actors.caregiver)).status, 403);
});

test('QA-WEEK-01 seven days of doses: marks per medicine and day, window, visibility', async () => {
  const f = await fixture(db);
  const g = '/groups/' + f.group,
    zone = 'Asia/Kolkata',
    today = DateTime.now().setZone(zone).startOf('day');
  const at = (days, hour) => today.minus({ days }).set({ hour }).toJSDate();
  const fixtureMed = await db.collection('medications').findOne({ _id: f.med });
  const medicine = (name, patch = {}) => ({
    ...fixtureMed,
    _id: new mongoose.Types.ObjectId(),
    name,
    startAt: at(20, 8),
    ...patch,
  });
  // Current through the window; stopped before it began; started after today.
  const amlo = medicine('Amlodipine'),
    old = medicine('Old syrup', { isActive: false, stoppedAt: at(10, 9) }),
    future = medicine('Future tablet', { startAt: at(-3, 8) });
  await db.collection('medications').insertMany([amlo, old, future]);
  const base = await db.collection('medication_logs').findOne({ _id: f.dose });
  const dose = (medId, name, when, status, patch = {}) => ({
    ...base,
    _id: new mongoose.Types.ObjectId(),
    medicationId: medId,
    medicationName: name,
    slotKey: randomUUID(),
    scheduledAt: when,
    status,
    ...patch,
  });
  await db.collection('medication_logs').insertMany([
    dose(amlo._id, 'Amlodipine', at(3, 20), 'MISSED'),
    dose(amlo._id, 'Amlodipine', at(3, 8), 'TAKEN'),
    dose(amlo._id, 'Amlodipine', at(2, 8), 'SKIPPED'),
    dose(amlo._id, 'Amlodipine', at(1, 8), 'CANCELLED'),
    dose(amlo._id, 'Amlodipine', at(8, 8), 'TAKEN'),
    dose(amlo._id, 'Amlodipine', at(1, 15), 'TAKEN', {
      doseType: 'PRN',
      scheduledAt: null,
      actedAt: at(1, 15),
      activeSlot: false,
    }),
  ]);
  const week = success(await api(g + '/dose-summary', f.actors.caregiver), 'DoseSummary');
  assert.equal(week.timezone, zone);
  assert.equal(week.today, today.toISODate());
  assert.equal(week.end, today.toISODate());
  assert.equal(week.start, today.minus({ days: 6 }).toISODate());
  assert.deepEqual(
    week.days.map((d) => d.date),
    [6, 5, 4, 3, 2, 1, 0].map((n) => today.minus({ days: n }).toISODate()),
  );
  assert.deepEqual(
    week.medications.map((m) => m.name),
    ['Amlodipine', 'Synthetic regimen'],
  );
  const a = week.medications[0];
  assert.equal(a.medicationId, String(amlo._id));
  assert.equal(a.isActive, true);
  assert.deepEqual(a.days[3].marks, ['TAKEN', 'MISSED']);
  assert.deepEqual(a.days[4].marks, ['SKIPPED']);
  assert.deepEqual(a.days[5], {
    date: today.minus({ days: 1 }).toISODate(),
    marks: [],
    cancelled: 1,
    asNeeded: 1,
  });
  assert.deepEqual(week.days[3], {
    date: today.minus({ days: 3 }).toISODate(),
    taken: 1,
    skipped: 0,
    missed: 1,
    notYet: 0,
    cancelled: 0,
    asNeeded: 0,
  });
  // The fixture's dose today is not marked yet.
  assert.equal(week.days[6].notYet, 1);
  assert.equal(week.truncated, false);

  // Earlier: the week ending eight days ago holds the older dose and the stopped medicine.
  const earlier = success(
    await api(g + '/dose-summary?end=' + today.minus({ days: 8 }).toISODate(), f.actors.admin),
    'DoseSummary',
  );
  assert.deepEqual(
    earlier.medications.map((m) => m.name),
    ['Amlodipine', 'Old syrup'],
  );
  assert.deepEqual(earlier.medications[0].days[6].marks, ['TAKEN']);
  assert.equal(earlier.medications[1].isActive, false);

  for (const bad of ['2026-02-30', 'yesterday', '1899-12-31', '2026-1-5'])
    assert.equal((await api(g + '/dose-summary?end=' + bad, f.actors.admin)).status, 400);
  assert.equal((await api(g + '/dose-summary', f.actors.outsider)).status, 403);
  assert.equal((await api(g + '/dose-summary')).status, 401);
});

test('application and not-found responses enforce restrictive browser security headers', async () => {
  for (const path of ['/', '/health/live', '/robots.txt', '/sitemap.xml']) {
    const response = await fetch(baseUrl() + path);
    assert.equal(response.status, path.endsWith('.txt') || path.endsWith('.xml') ? 404 : 200);
    const csp = response.headers.get('content-security-policy');
    assert.ok(csp?.includes("style-src 'self'"));
    assert.ok(csp?.includes("font-src 'self'"));
    assert.ok(csp?.includes("frame-ancestors 'none'"));
    assert.ok(csp?.includes("base-uri 'none'"));
    assert.ok(csp?.includes("form-action 'self'"));
    assert.ok(!csp?.includes('unsafe-inline'));
    assert.equal(response.headers.get('cross-origin-embedder-policy'), 'require-corp');
    assert.ok(response.headers.get('permissions-policy')?.includes('camera=()'));
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
});

test('real login, refresh rotation, origin rejection and logout revocation', async () => {
  const f = await fixture(db);
  const actor = f.actors.caregiver;
  const body = { identifier: actor.email, password: actor.password };
  assert.equal(
    (
      await api('/auth/login', {
        method: 'POST',
        body,
        headers: { Origin: 'https://invalid.example.test' },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await api('/auth/login', {
        method: 'POST',
        body: { ...body, password: 'incorrect-fictional-password' },
      })
    ).status,
    401,
  );
  const login = await api('/auth/login', { method: 'POST', body });
  const session = success(login, 'Auth');
  const cookie = login.headers.get('set-cookie');
  assert.ok(cookie?.includes('HttpOnly'));
  assert.ok(cookie?.includes('SameSite=Strict'));
  const refresh = await api('/auth/refresh', {
    method: 'POST',
    headers: { Cookie: cookie.split(';')[0] },
  });
  const rotated = success(refresh, 'Auth');
  assert.notEqual(refresh.headers.get('set-cookie').split(';')[0], cookie.split(';')[0]);
  assert.equal((await api('/groups', { token: rotated.accessToken })).status, 200);
  assert.equal(
    (await api('/auth/logout', { method: 'POST', token: rotated.accessToken })).status,
    204,
  );
  assert.equal((await api('/groups', { token: session.accessToken })).status, 401);
});

test('concurrent acknowledgements commit exactly one result with audit and outbox', async () => {
  const f = await fixture(db);
  const first = mutation(f.actors.caregiver.token, take());
  const other = mutation(f.actors.family.token, take());
  const results = await Promise.all([ack(f, first), ack(f, other)]);
  assert.deepEqual(results.map((x) => x.status).sort(), [200, 409]);
  const winner = results[0].status === 200 ? first : other;
  const stored = await db.collection('medication_logs').findOne({ _id: f.dose });
  assert.equal(stored.version, 2);
  assert.equal(stored.status, 'TAKEN');
  assert.equal(await db.collection('dose_history').countDocuments({ logId: f.dose }), 1);
  assert.equal(await db.collection('audit_logs').countDocuments({ entityId: f.dose }), 1);
  assert.equal(await db.collection('outbox_events').countDocuments({ aggregateId: f.dose }), 1);
  assert.equal(
    await db.collection('idempotency_records').countDocuments({ responseRef: f.dose }),
    1,
  );
  success(await ack(f, winner), 'Dose');
  assert.equal(
    (
      await ack(f, {
        ...winner,
        body: { ...winner.body, status: 'SKIPPED', skipReason: 'synthetic' },
      })
    ).status,
    409,
  );
  assert.equal(await db.collection('dose_history').countDocuments({ logId: f.dose }), 1);
  await Promise.all([publishOutbox(db), publishOutbox(db)]);
  const event = await db.collection('outbox_events').findOne({ aggregateId: f.dose });
  assert.equal(event.state, 'PUBLISHED');
  assert.equal(event.attempts, 1);
  const signal = await api('/groups/' + f.group + '/sync-status', f.actors.caregiver);
  assert.equal(signal.status, 200);
  assert.match(signal.data.revision, /^[a-f0-9-]{36}$/);
});

test('invalid dose requests and forbidden writes leave no persistence side effects', async () => {
  const f = await fixture(db);
  assert.equal((await ack(f, mutation(f.actors.outsider.token, take()))).status, 403);
  assert.equal(
    (
      await ack(
        f,
        mutation(f.actors.caregiver.token, {
          status: 'SKIPPED',
          actedAt: new Date().toISOString(),
        }),
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await ack(
        f,
        mutation(f.actors.caregiver.token, {
          status: 'TAKEN',
          actedAt: new Date(Date.now() + 3600000).toISOString(),
        }),
      )
    ).status,
    422,
  );
  assert.equal(
    (await ack(f, mutation(f.actors.caregiver.token, take(), randomUUID(), 2))).status,
    409,
  );
  assert.equal((await db.collection('medication_logs').findOne({ _id: f.dose })).version, 1);
  assert.equal(await db.collection('outbox_events').countDocuments({ aggregateId: f.dose }), 0);
  assert.equal(await db.collection('dose_history').countDocuments({ logId: f.dose }), 0);
});

test('checklist update and stale assignment are checked by actual HTTP and Mongo', async () => {
  const f = await fixture(db);
  const path = '/tasks/' + f.task + '/checklist/' + f.check;
  const opts = {
    ...mutation(f.actors.caregiver.token, {
      assignmentVersion: 2,
      isDone: true,
      clientOccurredAt: new Date().toISOString(),
    }),
    method: 'PATCH',
  };
  assert.equal((await api(path, opts)).status, 409);
  const result = success(
    await api(path, { ...opts, key: randomUUID(), body: { ...opts.body, assignmentVersion: 1 } }),
    'Task',
  );
  assert.equal(result.checklist[0].isDone, true);
  assert.equal((await db.collection('tasks').findOne({ _id: f.task })).version, 2);
});

test('privacy request deduplication and requester-only access', async () => {
  const f = await fixture(db);
  const opts = mutation(f.actors.caregiver.token, { type: 'ACCESS', groupId: String(f.group) });
  const row = success(await api('/privacy-requests', opts), 'PrivacyRequest', 201);
  assert.equal(row.status, 'PENDING');
  assert.equal(success(await api('/privacy-requests', opts), 'PrivacyRequest', 201).id, row.id);
  assert.equal((await api('/privacy-requests/' + row.id, f.actors.outsider)).status, 404);
  assert.equal(
    await db.collection('privacy_requests').countDocuments({ userId: f.actors.caregiver.userId }),
    1,
  );
});

test('replica-set transaction rollback preserves atomicity', async () => {
  const marker = randomUUID();
  await assert.rejects(
    tx(async (session) => {
      await db.collection('qa_rollback').insertOne({ marker }, { session });
      throw new Error('intentional synthetic rollback');
    }),
    /intentional synthetic rollback/,
  );
  assert.equal(await db.collection('qa_rollback').countDocuments({ marker }), 0);
});

test('bounded load: 100 authenticated snapshots, 10 concurrent, no errors', async (t) => {
  if (process.env.QA_ENABLE_PERFORMANCE !== 'true') {
    t.skip('Performance testing deferred');
    return;
  }
  const f = await fixture(db);
  const timings = [];
  const started = performance.now();
  for (let batch = 0; batch < 10; batch++) {
    await Promise.all(
      Array.from({ length: 10 }, async () => {
        const start = performance.now();
        const response = await api('/groups/' + f.group + '/snapshot', f.actors.caregiver);
        assert.equal(response.status, 200);
        timings.push(performance.now() - start);
      }),
    );
  }
  timings.sort((a, b) => a - b);
  const percentile = (p) => timings[Math.ceil(timings.length * p) - 1];
  const report = {
    requests: timings.length,
    concurrency: 10,
    errors: 0,
    p50Ms: Math.round(percentile(0.5)),
    p95Ms: Math.round(percentile(0.95)),
    p99Ms: Math.round(percentile(0.99)),
    requestsPerSecond: Math.round(100000 / (performance.now() - started)),
  };
  t.diagnostic('PERFORMANCE ' + JSON.stringify(report));
  assert.ok(report.p95Ms <= 2000, 'Synthetic CI p95 exceeded 2000 ms');
});

test('withdrawn consent blocks snapshots, sync and mutations', async () => {
  const f = await fixture(db);
  await db
    .collection('consent_records')
    .updateOne({ _id: f.consent }, { $set: { withdrawnAt: new Date() } });
  const path = '/groups/' + f.group;
  assert.equal((await api(path + '/snapshot', f.actors.admin)).status, 403);
  assert.equal((await api(path + '/sync-status', f.actors.caregiver)).status, 403);
  assert.equal((await ack(f, mutation(f.actors.caregiver.token, take()))).status, 403);
  assert.equal((await db.collection('medication_logs').findOne({ _id: f.dose })).version, 1);
  assert.equal(await db.collection('outbox_events').countDocuments({ aggregateId: f.dose }), 0);
});

test('real MFA login accepts a valid code once and rejects its replay', async () => {
  const f = await fixture(db);
  const actor = f.actors.caregiver;
  const secret = randomBytes(20);
  await db.collection('users').updateOne(
    { _id: actor.userId },
    {
      $set: {
        mfaEnabled: true,
        mfaLastStep: -1,
        mfaSecretEncrypted: seal(secret, loadKeyring()),
      },
    },
  );
  const body = { identifier: actor.email, password: actor.password };
  const missing = await api('/auth/login', { method: 'POST', body });
  assert.equal(missing.status, 401);
  assert.equal(missing.data.error.code, 'MFA_REQUIRED');
  const mfaCode = totp(secret, Math.floor(Date.now() / 30000));
  success(await api('/auth/login', { method: 'POST', body: { ...body, mfaCode } }), 'Auth');
  const replay = await api('/auth/login', { method: 'POST', body: { ...body, mfaCode } });
  assert.equal(replay.status, 401);
});

test('QA-EXIST-12 notification preferences default off, persist per account and validate', async () => {
  const f = await fixture(db);
  const path = '/account/notification-preferences';
  const initial = success(
    await api(path, { token: f.actors.family.token }),
    'NotificationPreferences',
  );
  assert.deepEqual(initial, {
    emailEnabled: false,
    emailScope: 'ALL',
    allUpdates: false,
    emailDeliverable: false,
  });
  const body = { emailEnabled: true, emailScope: 'HIGH_PRIORITY' };
  for (let i = 0; i < 2; i++)
    assert.deepEqual(
      success(
        await api(path, { token: f.actors.family.token, method: 'PUT', body }),
        'NotificationPreferences',
      ),
      { ...body, allUpdates: false, emailDeliverable: false },
    );
  // The care recipient's "all updates" choice is stored, and a request without it keeps it.
  assert.equal(
    success(
      await api(path, {
        token: f.actors.family.token,
        method: 'PUT',
        body: { ...body, allUpdates: true },
      }),
      'NotificationPreferences',
    ).allUpdates,
    true,
  );
  assert.equal(
    success(
      await api(path, { token: f.actors.family.token, method: 'PUT', body }),
      'NotificationPreferences',
    ).allUpdates,
    true,
  );
  // Fictional @example.test accounts are never deliverable; another account is unaffected.
  assert.equal((await api(path, { token: f.actors.admin.token })).data.emailEnabled, false);
  const stored = await db.collection('users').findOne({ _id: f.actors.family.userId });
  assert.equal(stored.notificationPreferences.emailScope, 'HIGH_PRIORITY');
  for (const bad of [
    { emailEnabled: 'true', emailScope: 'ALL' },
    { emailEnabled: true },
    { emailEnabled: true, emailScope: 'SOME' },
    { emailEnabled: true, emailScope: 'ALL', extra: 1 },
    { emailEnabled: true, emailScope: 'ALL', allUpdates: 'yes' },
  ])
    assert.equal(
      (await api(path, { token: f.actors.family.token, method: 'PUT', body: bad })).status,
      400,
    );
  assert.equal((await api(path, { method: 'PUT', body })).status, 401);
});

test('QA-NOTIFY-02 handover notifications: recipients by role, who did it, unread count and read-all', async () => {
  const f = await fixture(db);
  const { admin, family, caregiver } = f.actors;
  const rows = db.collection('notifications');
  const inbox = async (actor, taskId) =>
    success(
      await api('/notifications?limit=50', { token: actor.token }),
      'NotificationPage',
    ).items.filter((n) => n.sourceId === taskId);
  const unread = async (actor) =>
    success(
      await api('/notifications/unread-count', { token: actor.token }),
      'NotificationUnreadCount',
    );
  const created = success(
    await api('/groups/' + f.group + '/tasks', {
      token: family.token,
      method: 'POST',
      key: randomUUID(),
      body: {
        type: 'ERRAND',
        title: 'Fictional notified handover',
        scheduledAt: new Date(Date.now() + 3600000).toISOString(),
        requiresDocumentUpload: false,
        assigneeId: String(caregiver.userId),
        checklist: [{ label: 'Synthetic item' }],
      },
    }),
    'Task',
    201,
  );
  // The family member who created it is told nothing; the assignee and the admin above are.
  assert.equal(await rows.countDocuments({ sourceId: oid(created.id), userId: family.userId }), 0);
  const assigned = await inbox(caregiver, created.id);
  assert.deepEqual(
    assigned.map((n) => [n.type, n.sourceType, n.sourceTitle, n.actorName, n.state]),
    [['TASK_ASSIGNED', 'TASK', 'Fictional notified handover', 'Fictional family', 'UNREAD']],
  );
  assert.deepEqual(
    (await inbox(admin, created.id)).map((n) => [n.type, n.actorName, n.subjectName]),
    [['TASK_CREATED', 'Fictional family', 'Fictional caregiver']],
  );
  success(
    await api('/tasks/' + created.id + '/respond', {
      token: caregiver.token,
      method: 'POST',
      key: randomUUID(),
      version: created.version,
      body: { assignmentVersion: created.assignmentVersion, action: 'ACCEPT' },
    }),
    'Task',
  );
  // The caregiver's own action reaches the creator and the admin, never the caregiver.
  assert.deepEqual(
    (await inbox(caregiver, created.id)).map((n) => n.type),
    ['TASK_ASSIGNED'],
  );
  assert.deepEqual(
    (await inbox(family, created.id)).map((n) => [n.type, n.actorName]),
    [['TASK_ACCEPTED', 'Fictional caregiver']],
  );
  assert.deepEqual((await inbox(admin, created.id)).map((n) => n.type).sort(), [
    'TASK_ACCEPTED',
    'TASK_CREATED',
  ]);
  // The count is the number of unread entries the inbox shows: the two updates on this handover
  // make one entry and count once. Reading them lowers the count by that one entry without
  // touching anyone else's rows.
  const before = await unread(admin);
  assert.equal(before.capped, false);
  const unreadRows = success(
    await api('/notifications?state=UNREAD&limit=50', { token: admin.token }),
    'NotificationPage',
  ).items;
  assert.equal(unreadRows.filter((n) => n.sourceId === created.id).length, 2);
  assert.equal(
    before.count,
    new Set(unreadRows.map((n) => (n.sourceType === 'TASK' ? n.sourceId : n.id))).size,
  );
  assert.ok(before.count < unreadRows.length);
  assert.equal(
    success(
      await api('/notifications/read-all?sourceId=' + created.id, {
        token: admin.token,
        method: 'POST',
      }),
      'NotificationReadAll',
    ).updated,
    2,
  );
  assert.equal((await unread(admin)).count, before.count - 1);
  assert.equal(
    await rows.countDocuments({ sourceId: oid(created.id), userId: admin.userId, state: 'READ' }),
    2,
  );
  assert.equal(
    await rows.countDocuments({
      sourceId: oid(created.id),
      userId: family.userId,
      state: 'UNREAD',
    }),
    1,
  );
  // Reading everything is repeatable and leaves one audit entry for the change.
  const all = '/notifications/read-all';
  assert.ok(
    success(await api(all, { token: family.token, method: 'POST' }), 'NotificationReadAll')
      .updated >= 1,
  );
  assert.equal(
    success(await api(all, { token: family.token, method: 'POST' }), 'NotificationReadAll').updated,
    0,
  );
  assert.deepEqual(await unread(family), { count: 0, capped: false });
  assert.equal(
    await db
      .collection('audit_logs')
      .countDocuments({ actorId: family.userId, action: 'NOTIFICATIONS_READ_ALL' }),
    1,
  );
  assert.equal(
    (await api(all + '?sourceId=not-an-id', { token: family.token, method: 'POST' })).status,
    400,
  );
  assert.equal((await api(all, { method: 'POST' })).status, 401);
  assert.equal((await api('/notifications/unread-count')).status, 401);
});

test('QA-PICTURE-01 profile picture: save without metadata, who may see it, replace and remove', async () => {
  const f = await fixture(db);
  const other = await fixture(db);
  const { admin, family, caregiver, outsider } = f.actors;
  const save = (actor, image) =>
    api('/account/picture', { token: actor.token, method: 'PUT', body: { image } });
  const picture = (actor, owner) =>
    api('/users/' + String(owner.userId) + '/picture', { token: actor.token });
  const roster = async (actor) =>
    success(await api('/groups/' + f.group + '/members', { token: actor.token }), 'MemberPage')
      .items;
  const versionOf = (members, who) =>
    members.find((m) => m.userId === String(who.userId)).pictureVersion;

  // Nobody has a picture: reading one answers 404 and no member carries a version.
  assert.equal((await picture(family, family)).status, 404);
  assert.equal(versionOf(await roster(admin), family), undefined);

  // What is not a small square JPEG is refused and nothing is stored.
  assert.equal((await save(family, WIDE_PICTURE)).status, 422);
  assert.equal((await save(family, Buffer.from('not a picture').toString('base64'))).status, 422);
  assert.equal((await save(family, 'not base64!')).status, 400);
  assert.equal((await save(family, 'A'.repeat(100004))).status, 400);
  assert.equal(
    (await api('/account/picture', { token: family.token, method: 'PUT', body: {} })).status,
    400,
  );
  assert.equal(await db.collection('profile_pictures').countDocuments({ _id: family.userId }), 0);

  // Saved: the account carries version 1 and the stored picture has lost its colour profile.
  const saved = success(await save(family, SAMPLE_PICTURE), 'User');
  assert.equal(saved.pictureVersion, 1);
  const mine = success(await picture(family, family), 'ProfilePicture');
  assert.equal(mine.userId, String(family.userId));
  assert.equal(mine.version, 1);
  const sent = Buffer.from(SAMPLE_PICTURE, 'base64'),
    stored = Buffer.from(mine.image, 'base64');
  assert.equal(sent.includes('ICC_PROFILE'), true);
  assert.equal(stored.includes('ICC_PROFILE'), false);
  assert.ok(stored.length < sent.length);
  assert.deepEqual([stored[0], stored[1], stored.at(-2), stored.at(-1)], [0xff, 0xd8, 0xff, 0xd9]);

  // Members of the same circle see it, and the list of members says who has a picture.
  for (const member of [admin, caregiver])
    assert.equal(success(await picture(member, family), 'ProfilePicture').image, mine.image);
  const members = await roster(caregiver);
  assert.equal(versionOf(members, family), 1);
  assert.equal(versionOf(members, admin), undefined);
  const snapshot = success(
    await api('/groups/' + f.group + '/snapshot', { token: admin.token }),
    'Snapshot',
  );
  assert.equal(versionOf(snapshot.members, family), 1);

  // Nobody outside the circle: not someone without a circle, not another circle's admin.
  assert.equal((await picture(outsider, family)).status, 404);
  assert.equal((await picture(other.actors.admin, family)).status, 404);
  assert.equal((await picture(family, { userId: 'not-an-id' })).status, 400);
  assert.equal((await api('/users/' + String(family.userId) + '/picture')).status, 401);

  // Someone waiting to join is seen by that circle's administrator only, while they wait.
  success(await save(outsider, SAMPLE_PICTURE), 'User');
  assert.equal((await picture(admin, outsider)).status, 404);
  const now = new Date();
  const asked = await db.collection('invite_redemptions').insertOne({
    groupId: f.group,
    inviteId: new mongoose.Types.ObjectId(),
    userId: outsider.userId,
    status: 'PENDING_APPROVAL',
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
  success(await picture(admin, outsider), 'ProfilePicture');
  assert.equal((await picture(family, outsider)).status, 404);
  assert.equal((await picture(other.actors.admin, outsider)).status, 404);
  const waiting = success(
    await api('/groups/' + f.group + '/redemptions?status=PENDING_APPROVAL', {
      token: admin.token,
    }),
    'AdminRedemptionPage',
  ).items.find((r) => r.userId === String(outsider.userId));
  assert.equal(waiting.pictureVersion, 1);
  await db
    .collection('invite_redemptions')
    .updateOne({ _id: asked.insertedId }, { $set: { status: 'REJECTED' } });
  assert.equal((await picture(admin, outsider)).status, 404);

  // A new picture has a new version; removing it removes the bytes, and versions never repeat.
  assert.equal(success(await save(family, SAMPLE_PICTURE), 'User').pictureVersion, 2);
  assert.equal(success(await picture(admin, family), 'ProfilePicture').version, 2);
  const removed = success(
    await api('/account/picture', { token: family.token, method: 'DELETE' }),
    'User',
  );
  assert.equal(removed.pictureVersion, undefined);
  assert.equal((await picture(family, family)).status, 404);
  assert.equal((await picture(admin, family)).status, 404);
  assert.equal(versionOf(await roster(admin), family), undefined);
  const row = await db.collection('profile_pictures').findOne({ _id: family.userId });
  assert.equal(row.data, undefined);
  success(await api('/account/picture', { token: family.token, method: 'DELETE' }), 'User');
  assert.equal(success(await save(family, SAMPLE_PICTURE), 'User').pictureVersion, 3);
  assert.deepEqual(
    (
      await db
        .collection('audit_logs')
        .find({ actorId: family.userId, action: /^ACCOUNT_PICTURE_/ })
        .sort({ occurredAt: 1, _id: 1 })
        .toArray()
    ).map((a) => a.action),
    [
      'ACCOUNT_PICTURE_SET',
      'ACCOUNT_PICTURE_SET',
      'ACCOUNT_PICTURE_REMOVED',
      'ACCOUNT_PICTURE_SET',
    ],
  );
  assert.equal((await api('/account/picture', { method: 'DELETE' })).status, 401);
});

test('QA-PLACE-01 place search without a server key: off for members, closed to everyone else', async () => {
  const f = await fixture(db);
  const other = await fixture(db);
  const { admin, caregiver } = f.actors;
  const base = '/groups/' + f.group + '/place-search';
  const search = { query: 'Apollo Hospital Nashik', sessionToken: randomUUID() };
  const chosen = { placeId: 'ChIJ_fictional-place-id', sessionToken: search.sessionToken };
  const post = (path, body, token) => api(base + path, { token, method: 'POST', body });

  // The QA server has no GOOGLE_MAPS_SERVER_KEY: every member is told that search is off, and
  // a search answers 503 with its own code without anything being asked of Google.
  for (const actor of [admin, caregiver]) {
    assert.deepEqual(
      success(await api(base + '/status', { token: actor.token }), 'PlaceSearchStatus'),
      { enabled: false, map: false },
    );
    for (const [path, body] of [
      ['/suggestions', search],
      ['/details', chosen],
    ]) {
      const refused = await post(path, body, actor.token);
      assert.equal(refused.status, 503);
      assert.equal(refused.data.error.code, 'PLACE_SEARCH_UNAVAILABLE');
    }
  }

  // A pasted maps link needs no key: a long link is read on the server without asking
  // anyone, and every member may ask. What is no maps link is refused as unreadable.
  const link =
    'https://www.google.com/maps/place/Apollo+Hospitals/@20.0135,73.8142,17z/data=!3d20.0121955!4d73.8160368';
  for (const actor of [admin, caregiver])
    assert.deepEqual(success(await post('/link', { url: link }, actor.token), 'PlaceLink'), {
      position: { latitude: 20.0121955, longitude: 73.8160368 },
      name: 'Apollo Hospitals',
    });
  assert.deepEqual(
    success(
      await post('/link', { url: 'https://maps.google.com/?q=Apollo+Hospitals' }, admin.token),
      'PlaceLink',
    ),
    { query: 'Apollo Hospitals' },
  );
  for (const url of ['https://example.com/maps/@20,73,17z', 'https://www.google.com/search?q=x'])
    assert.equal((await post('/link', { url }, admin.token)).status, 422, url);
  // The group that every care circle answer carries says the same as the status request.
  assert.deepEqual(
    success(await api('/groups/' + f.group, { token: admin.token }), 'Group').places,
    { search: false, map: false },
  );

  // A body outside the contract is refused as such.
  for (const [path, body] of [
    ['/link', { url: 'Apollo Hospital' }],
    ['/link', { url: 'ftp://maps.google.com/x' }],
    ['/link', {}],
    ['/suggestions', { query: 'ab', sessionToken: search.sessionToken }],
    ['/suggestions', { query: search.query, sessionToken: 'not-a-uuid' }],
    ['/suggestions', { ...search, near: 'me' }],
    ['/details', { placeId: 'a/b', sessionToken: search.sessionToken }],
    ['/details', { sessionToken: search.sessionToken }],
  ])
    assert.equal((await post(path, body, admin.token)).status, 400, JSON.stringify(body));

  // Someone from another circle, and a caller without a token, learn nothing: who is asking
  // is settled before the body is looked at.
  for (const [path, body] of [
    ['/suggestions', search],
    ['/details', chosen],
    ['/link', { url: link }],
    ['/suggestions', { nonsense: true }],
  ]) {
    assert.equal((await post(path, body, other.actors.admin.token)).status, 403);
    assert.equal((await post(path, body)).status, 401);
  }
  assert.equal((await api(base + '/status', { token: other.actors.admin.token })).status, 403);
  assert.equal((await api(base + '/status')).status, 401);
});

test('QA-PLACE-02 places with a pin: stored by the server rules, served while they may be', async () => {
  const f = await fixture(db);
  const { admin, family, caregiver } = f.actors;
  const at = { latitude: 20.0122, longitude: 73.81604 };
  const when = new Date(Date.now() + 86400000).toISOString();
  const create = (location) =>
    api('/groups/' + f.group + '/tasks', {
      ...mutation(admin.token, {
        type: 'APPOINTMENT',
        title: 'Cardiology review',
        scheduledAt: when,
        requiresDocumentUpload: false,
        location,
      }),
      version: undefined,
    });
  const read = async (actor, id) =>
    success(await api('/tasks/' + id, { token: actor.token }), 'Task');

  // A pin the person placed: stored to six decimals and stamped by the server, not the request.
  const mine = success(
    await create({
      facilityName: 'Dr Mehta clinic',
      pin: {
        latitude: 20.01220049,
        longitude: 73.81604,
        source: 'PERSON',
        setAt: '2030-01-01T00:00:00Z',
      },
    }),
    'Task',
    201,
  );
  assert.deepEqual(
    { ...mine.location.pin, setAt: undefined },
    { ...at, source: 'PERSON', setAt: undefined },
  );
  assert.ok(Math.abs(Date.parse(mine.location.pin.setAt) - Date.now()) < 60000);

  // A pin from Google needs the place id it belongs to.
  assert.equal(
    (await create({ facilityName: 'Apollo Hospitals', pin: { ...at, source: 'GOOGLE' } })).status,
    422,
  );
  assert.equal(
    (
      await create({
        facilityName: 'Apollo Hospitals',
        placeId: 'a/b',
        pin: { ...at, source: 'GOOGLE' },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await create({
        facilityName: 'Apollo Hospitals',
        pin: { latitude: 91, longitude: 0, source: 'PERSON' },
      })
    ).status,
    400,
  );
  const google = success(
    await create({
      facilityName: 'Apollo Hospitals',
      address: 'Nashik',
      placeId: 'ChIJ_fictional-1',
      pin: { ...at, source: 'GOOGLE' },
    }),
    'Task',
    201,
  );
  assert.equal(google.location.placeId, 'ChIJ_fictional-1');
  assert.equal(google.location.pin.source, 'GOOGLE');
  // Another member who may read the handover reads the same place. A caregiver it is not
  // assigned to is told nothing about it, as for any handover.
  assert.deepEqual((await read(family, google.id)).location, google.location);
  assert.equal((await api('/tasks/' + google.id, { token: caregiver.token })).status, 404);

  // Saving the same pin again keeps its moment; the words around it may change.
  const edited = success(
    await api('/tasks/' + google.id, {
      ...mutation(
        admin.token,
        {
          location: {
            facilityName: 'Apollo Hospitals',
            address: 'Swaminarayan Nagar, Nashik',
            placeId: 'ChIJ_fictional-1',
            pin: { ...at, source: 'GOOGLE' },
          },
        },
        randomUUID(),
        google.version,
      ),
      method: 'PATCH',
    }),
    'Task',
  );
  assert.equal(edited.location.pin.setAt, google.location.pin.setAt);
  assert.equal(edited.location.address, 'Swaminarayan Nagar, Nashik');

  // After 30 days a pin that came from Google is no longer served; the place id is.
  await db
    .collection('tasks')
    .updateOne(
      { _id: oid(google.id) },
      { $set: { 'location.pin.setAt': new Date(Date.now() - 31 * 86400000) } },
    );
  const aged = (await read(admin, google.id)).location;
  assert.equal(aged.pin, undefined);
  assert.equal(aged.placeId, 'ChIJ_fictional-1');
  // A person's pin is served however old it is.
  await db
    .collection('tasks')
    .updateOne(
      { _id: oid(mine.id) },
      { $set: { 'location.pin.setAt': new Date(Date.now() - 400 * 86400000) } },
    );
  assert.equal((await read(admin, mine.id)).location.pin.source, 'PERSON');

  // The preferred hospital: a place needs a name, and clearing the name clears the place.
  const group = async () =>
    success(await api('/groups/' + f.group, { token: admin.token }), 'Group');
  const patch = async (body) =>
    api('/groups/' + f.group, {
      ...mutation(admin.token, body, randomUUID(), (await group()).version),
      method: 'PATCH',
    });
  const place = {
    address: 'Nashik',
    placeId: 'ChIJ_fictional-1',
    pin: { ...at, source: 'GOOGLE' },
  };
  assert.equal((await patch({ preferredHospitalPlace: place })).status, 422);
  const saved = success(
    await patch({ preferredHospital: 'Apollo Hospitals', preferredHospitalPlace: place }),
    'Group',
  );
  assert.equal(saved.preferredHospitalPlace.address, 'Nashik');
  assert.equal(saved.preferredHospitalPlace.pin.source, 'GOOGLE');
  const cleared = success(await patch({ preferredHospital: null }), 'Group');
  assert.equal(cleared.preferredHospital, null);
  assert.equal(cleared.preferredHospitalPlace, null);
});

test('QA-PLACE-03 saved places: who may change the list, whole-place edits, removal, replay', async () => {
  const f = await fixture(db);
  const other = await fixture(db);
  const { admin, family, caregiver } = f.actors;
  const list = '/groups/' + f.group + '/saved-places';
  const at = { latitude: 20.0122, longitude: 73.81604 };
  const listed = async (actor) =>
    success(await api(list, { token: actor.token }), 'SavedPlaceList').items;
  const create = (actor, body, key = randomUUID()) =>
    api(list, { token: actor.token, method: 'POST', key, body });
  const change = (actor, place, body) =>
    api('/saved-places/' + place.id, {
      ...mutation(actor.token, body, randomUUID(), place.version),
      method: 'PATCH',
    });
  const remove = (actor, place, key = randomUUID()) =>
    api('/saved-places/' + place.id + '/remove', {
      token: actor.token,
      method: 'POST',
      key,
      version: place.version,
    });

  assert.deepEqual(await listed(caregiver), []);
  // Administrators and family members save places; a caregiver may only read the list.
  assert.equal((await create(caregiver, { name: 'Dr Mehta clinic' })).status, 403);
  const key = randomUUID();
  const clinic = success(
    await create(family, { name: ' Dr Mehta clinic ', pin: { ...at, source: 'PERSON' } }, key),
    'SavedPlace',
    201,
  );
  assert.equal(clinic.name, 'Dr Mehta clinic');
  assert.equal(clinic.version, 1);
  // The same request again answers with the same place and saves nothing twice.
  assert.equal(
    success(
      await create(family, { name: ' Dr Mehta clinic ', pin: { ...at, source: 'PERSON' } }, key),
      'SavedPlace',
      201,
    ).id,
    clinic.id,
  );
  const hospital = success(
    await create(admin, {
      name: 'Apollo Hospitals',
      address: 'Nashik',
      placeId: 'ChIJ_fictional-1',
      pin: { ...at, source: 'GOOGLE' },
    }),
    'SavedPlace',
    201,
  );
  assert.equal(
    (await create(admin, { name: 'No id', pin: { ...at, source: 'GOOGLE' } })).status,
    422,
  );
  assert.equal((await create(admin, { address: 'Nashik' })).status, 400);
  // Listed by name, to every member of the circle and to nobody else.
  assert.deepEqual(
    (await listed(caregiver)).map((p) => p.name),
    ['Apollo Hospitals', 'Dr Mehta clinic'],
  );
  assert.equal((await api(list, { token: other.actors.admin.token })).status, 403);
  assert.equal((await change(other.actors.admin, clinic, { name: 'Theirs now' })).status, 403);

  // The whole place is given again: the address is new, the pin that was left out is gone,
  // and the pin that came back unchanged keeps its moment.
  assert.equal((await change(caregiver, clinic, { name: 'Clinic' })).status, 403);
  const renamed = success(
    await change(admin, clinic, { name: 'Mehta clinic', address: 'MG Road' }),
    'SavedPlace',
  );
  assert.deepEqual(
    [renamed.name, renamed.address, renamed.pin, renamed.version],
    ['Mehta clinic', 'MG Road', undefined, 2],
  );
  assert.equal((await change(admin, clinic, { name: 'Stale' })).status, 409);
  const kept = success(
    await change(admin, hospital, {
      name: 'Apollo Hospitals Nashik',
      placeId: 'ChIJ_fictional-1',
      pin: { ...at, source: 'GOOGLE' },
    }),
    'SavedPlace',
  );
  assert.equal(kept.pin.setAt, hospital.pin.setAt);
  assert.equal(kept.address, undefined);

  // After 30 days a pin from Google is not served; the place and its id are.
  await db
    .collection('saved_places')
    .updateOne(
      { _id: oid(hospital.id) },
      { $set: { 'pin.setAt': new Date(Date.now() - 31 * 86400000) } },
    );
  const aged = (await listed(family)).find((p) => p.id === hospital.id);
  assert.equal(aged.pin, undefined);
  assert.equal(aged.placeId, 'ChIJ_fictional-1');

  // Removed: off the list for everyone, and no longer there to change.
  assert.equal((await remove(caregiver, renamed)).status, 403);
  const removeKey = randomUUID();
  const gone = success(await remove(family, renamed, removeKey), 'SavedPlace');
  assert.ok(gone.removedAt);
  assert.equal(success(await remove(family, renamed, removeKey), 'SavedPlace').id, gone.id);
  assert.deepEqual(
    (await listed(admin)).map((p) => p.id),
    [hospital.id],
  );
  assert.equal((await change(admin, gone, { name: 'Back again' })).status, 404);
  // Each change left one audit entry about the circle, naming the saved place by id only.
  const audit = await db
    .collection('audit_logs')
    .find({ groupId: f.group, action: /^SAVED_PLACE_/ })
    .sort({ occurredAt: 1, _id: 1 })
    .toArray();
  assert.deepEqual(
    audit.map((entry) => entry.action),
    [
      'SAVED_PLACE_CREATED',
      'SAVED_PLACE_CREATED',
      'SAVED_PLACE_UPDATED',
      'SAVED_PLACE_UPDATED',
      'SAVED_PLACE_REMOVED',
    ],
  );
  assert.ok(
    audit.every(
      (entry) => entry.entityType === 'GROUP' && !JSON.stringify(entry).includes('Mehta'),
    ),
  );
});

test('QA-NOTIFY-01 email digests: opt-in, visibility, exactly-once claims, retry and budget', async () => {
  const f = await fixture(db);
  const now = new Date();
  const policy = parsePilotAllowlist('@pilot-qa.example.com');
  const mailbox = (label) => 'qa-' + label + '-' + f.group + '@pilot-qa.example.com';
  // Admin opts in with a real-looking invited address; family stays opted out.
  await db.collection('users').updateOne(
    { _id: f.actors.admin.userId },
    {
      $set: {
        emailNormalized: mailbox('admin'),
        notificationPreferences: { emailEnabled: true, emailScope: 'ALL' },
      },
    },
  );
  await db
    .collection('users')
    .updateOne({ _id: f.actors.family.userId }, { $set: { emailNormalized: mailbox('family') } });
  const note = (userId, extra) => ({
    _id: new mongoose.Types.ObjectId(),
    userId,
    groupId: f.group,
    sourceId: f.dose,
    type: 'DOSE_MISSED_ALERT',
    priority: 'HIGH',
    state: 'UNREAD',
    deliveryState: 'PENDING',
    version: 1,
    dedupeKey: 'QA-NOTIFY:' + randomUUID(),
    createdAt: now,
    updatedAt: now,
    ...extra,
  });
  const rows = {
    current: note(f.actors.admin.userId),
    read: note(f.actors.admin.userId, { state: 'READ' }),
    stale: note(f.actors.admin.userId, { createdAt: new Date(+now - 4 * 3600000) }),
    missingSource: note(f.actors.admin.userId, { sourceId: new mongoose.Types.ObjectId() }),
    optedOut: note(f.actors.family.userId),
  };
  await db.collection('notifications').insertMany(Object.values(rows));
  const sent = [];
  const deps = (mailer, dailyLimit = 9999) => ({
    db,
    mailer,
    appOrigin: 'https://pilot.example.com',
    dailyLimit,
    policy,
    now,
    groupId: f.group,
    log: () => {},
  });
  const recording = { send: async (m) => sent.push(m) && { providerId: null } };
  const first = await deliverNotificationEmails(deps(recording));
  assert.equal(first.sent, 1);
  assert.equal(first.expired, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, mailbox('admin'));
  assert.equal(sent[0].subject, 'Action needed: Dose unconfirmed at deadline');
  assert.doesNotMatch(sent[0].text, /Fictional|Synthetic regimen/);
  // The line links to the page it is about, by ids read from the stored notification: a dose
  // opens Medications in its care circle. The dose itself is not identified.
  const circleAddress = 'https://pilot.example.com/#/c/' + String(f.group);
  assert.ok(sent[0].text.includes('  Open Medications: ' + circleAddress + '/medications\n'));
  assert.ok(
    sent[0].text.includes('See all notifications in Ovi: ' + circleAddress + '/notifications'),
  );
  assert.ok(!sent[0].text.includes(String(rows.current.sourceId)));
  const state = async (row) =>
    (await db.collection('notifications').findOne({ _id: row._id })).deliveryState;
  assert.equal(await state(rows.current), 'SENT');
  assert.equal(await state(rows.read), 'SKIPPED');
  assert.equal(await state(rows.stale), 'EXPIRED');
  assert.equal(await state(rows.missingSource), 'SKIPPED');
  assert.equal(await state(rows.optedOut), 'SKIPPED');
  // A second pass sends nothing again.
  assert.equal((await deliverNotificationEmails(deps(recording))).sent, 0);
  assert.equal(sent.length, 1);

  // Removed members are not emailed even for a still-pending notification.
  const afterRemoval = note(f.actors.admin.userId);
  await db.collection('notifications').insertOne(afterRemoval);
  await db
    .collection('group_memberships')
    .updateOne({ groupId: f.group, userId: f.actors.admin.userId }, { $set: { removedAt: now } });
  await deliverNotificationEmails(deps(recording));
  assert.equal(await state(afterRemoval), 'SKIPPED');
  assert.equal(sent.length, 1);
  await db
    .collection('group_memberships')
    .updateOne({ groupId: f.group, userId: f.actors.admin.userId }, { $set: { removedAt: null } });

  // Provider outages are retried up to the attempt limit, then fail without duplicates.
  const flaky = note(f.actors.admin.userId);
  await db.collection('notifications').insertOne(flaky);
  const down = {
    send: async () => {
      throw new EmailDeliveryError('PROVIDER_UNAVAILABLE', 503);
    },
  };
  assert.equal((await deliverNotificationEmails(deps(down))).deferred, 1);
  assert.equal(await state(flaky), 'PENDING');
  await deliverNotificationEmails(deps(down));
  assert.equal((await deliverNotificationEmails(deps(down))).failed, 1);
  const failed = await db.collection('notifications').findOne({ _id: flaky._id });
  assert.equal(failed.deliveryState, 'FAILED');
  assert.equal(failed.deliveryAttempts, 3);

  // With the shared counter at the notification cap, items wait and identity codes keep headroom.
  const capped = note(f.actors.admin.userId);
  await db.collection('notifications').insertOne(capped);
  const day = now.toISOString().slice(0, 10);
  const counter = await db.collection('auth_attempts').findOne({ _id: 'email-budget:' + day });
  const used = counter?.count ?? 0;
  const result = await deliverNotificationEmails(deps(recording, used + 1));
  assert.equal(result.deferred, 1);
  assert.equal(await state(capped), 'PENDING');
  assert.equal(sent.length, 1);
});
