import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { output } from '../server/contracts.mts';
import { tx } from '../server/db.mts';
import { publishOutbox } from '../server/outbox.mts';
import { seal, totp } from '../server/identity.mts';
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
        mfaSecretEncrypted: seal(secret, new TextEncoder().encode(process.env.JWT_SECRET)),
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
