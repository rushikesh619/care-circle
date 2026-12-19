import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { output } from '../server/contracts.mts';
import { tx } from '../server/db.mts';
import { publishOutbox } from '../server/outbox.mts';
import { seal, totp } from '../server/identity.mts';
import { loadKeyring } from '../server/keys.mts';
import { deliverNotificationEmails } from '../server/notification-email.mts';
import { EmailDeliveryError } from '../server/email.mts';
import { parsePilotAllowlist } from '../server/pilot-identifiers.mts';
import { qaDatabase, fixture, baseUrl } from './fixtures.mjs';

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
  assert.deepEqual(initial, { emailEnabled: false, emailScope: 'ALL', emailDeliverable: false });
  const body = { emailEnabled: true, emailScope: 'HIGH_PRIORITY' };
  for (let i = 0; i < 2; i++)
    assert.deepEqual(
      success(
        await api(path, { token: f.actors.family.token, method: 'PUT', body }),
        'NotificationPreferences',
      ),
      { ...body, emailDeliverable: false },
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
  ])
    assert.equal(
      (await api(path, { token: f.actors.family.token, method: 'PUT', body: bad })).status,
      400,
    );
  assert.equal((await api(path, { method: 'PUT', body })).status, 401);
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
