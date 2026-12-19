import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import mongoose from 'mongoose';
import { qaDatabase, fixture } from './fixtures.mjs';
import { proxyClient } from './fault-proxy.mjs';
import { api, success } from './vault-http-fixtures.mjs';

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
    await proxy.enabled('mongo', true);
  } finally {
    await mongoose.disconnect();
  }
});

test('MongoDB outage rejects login safely and recovers without restarting the API', async () => {
  const f = await fixture(db);
  const actor = f.actors.caregiver;
  const login = {
    method: 'POST',
    body: { identifier: actor.email, password: actor.password },
  };
  const sessions = db.collection('sessions');
  const before = await sessions.countDocuments({ userId: actor.userId });
  await proxy.enabled('mongo', false);
  try {
    const result = await api('/auth/login', actor, login);
    assert.equal(result.status, 503);
    assert.equal(result.data.error.code, 'DEPENDENCY_UNAVAILABLE');
    assert.equal(await sessions.countDocuments({ userId: actor.userId }), before);
  } finally {
    await proxy.enabled('mongo', true);
  }
  const session = success(await api('/auth/login', actor, login), 200, 'Auth');
  assert.equal((await api('/groups', { token: session.accessToken })).status, 200);
  assert.equal(await sessions.countDocuments({ userId: actor.userId }), before + 1);
});

test('interrupted dose acknowledgement recovers exactly once with its original key', async () => {
  const f = await fixture(db);
  const actor = f.actors.caregiver;
  const path = '/medication-logs/' + f.dose + '/ack';
  const options = {
    method: 'POST',
    version: 1,
    key: randomUUID(),
    body: { status: 'TAKEN', actedAt: new Date().toISOString() },
  };
  await proxy.enabled('mongo', false);
  const interrupted = api(path, actor, options);
  // Attach an error handler immediately while the connection is unavailable.
  const result = interrupted.then(
    (value) => ({ value }),
    (error) => ({ error }),
  );
  try {
    await delay(1200);
    const row = await db.collection('medication_logs').findOne({ _id: f.dose });
    assert.equal(row.version, 1);
    assert.equal(row.status, 'SCHEDULED');
    assert.equal(await db.collection('dose_history').countDocuments({ logId: f.dose }), 0);
  } finally {
    await proxy.enabled('mongo', true);
  }
  const outcome = await result;
  if (outcome.error) throw outcome.error;
  assert.ok([200, 503].includes(outcome.value.status));
  const dose = success(await api(path, actor, options), 200, 'Dose');
  assert.equal(dose.version, 2);
  assert.equal(dose.status, 'TAKEN');
  const stored = await db.collection('medication_logs').findOne({ _id: f.dose });
  assert.equal(stored.version, 2);
  assert.equal(await db.collection('dose_history').countDocuments({ logId: f.dose }), 1);
  assert.equal(await db.collection('audit_logs').countDocuments({ entityId: f.dose }), 1);
  assert.equal(await db.collection('outbox_events').countDocuments({ aggregateId: f.dose }), 1);
  const records = db.collection('idempotency_records');
  assert.equal(await records.countDocuments({ responseRef: f.dose }), 1);
});

test('QA-NET-01 concurrent group reads fail closed during Mongo outage and recover', async () => {
  const f = await fixture(db);
  const actor = f.actors.caregiver;
  const path = '/groups/' + f.group + '/snapshot';
  const reads = () => Promise.all(Array.from({ length: 5 }, () => api(path, actor)));
  await proxy.enabled('mongo', false);
  try {
    const results = await reads();
    for (const result of results) {
      assert.equal(result.status, 503);
      assert.equal(result.data.error.code, 'DEPENDENCY_UNAVAILABLE');
      assert.equal(Object.hasOwn(result.data, 'group'), false);
    }
  } finally {
    await proxy.enabled('mongo', true);
  }
  for (const result of await reads()) {
    const snapshot = success(result, 200, 'Snapshot');
    assert.equal(snapshot.group.id, String(f.group));
  }
  const delayed = await proxy.withToxic('mongo', 'latency', 100, reads);
  for (const result of delayed) {
    const snapshot = success(result, 200, 'Snapshot');
    assert.equal(snapshot.group.id, String(f.group));
  }
});

test('QA-NET-02 bounded Mongo bandwidth reduction and repeated disconnection recover', async (t) => {
  const f = await fixture(db),
    a = f.actors.caregiver,
    path = '/groups/' + f.group + '/snapshot';
  const slowed = await proxy.withToxic('mongo', 'bandwidth', 128, () => api(path, a));
  assert.equal(success(slowed, 200, 'Snapshot').group.id, String(f.group));
  for (let i = 0; i < 2; i++) {
    await proxy.enabled('mongo', false);
    try {
      assert.equal((await api(path, a)).status, 503);
    } finally {
      await proxy.enabled('mongo', true);
    }
    // Reconnection is asynchronous after the proxy reopens. Fail closed during recovery,
    // require a correct authenticated snapshot within a fixed synthetic recovery budget.
    const started = performance.now();
    const budget = 30000;
    let recovered = false;
    do {
      const result = await api(path, a);
      if (result.status === 200) {
        assert.equal(success(result, 200, 'Snapshot').group.id, String(f.group));
        recovered = true;
        break;
      }
      assert.equal(result.status, 503);
      assert.equal(result.data.error.code, 'DEPENDENCY_UNAVAILABLE');
      assert.equal(Object.hasOwn(result.data, 'group'), false);
      await delay(250);
    } while (performance.now() - started < budget);
    const elapsed = Math.round(performance.now() - started);
    t.diagnostic('MONGO_RECONNECT_MS cycle=' + (i + 1) + ' elapsed=' + elapsed);
    assert.ok(recovered && elapsed <= budget, 'Mongo recovery exceeded 30-second QA budget');
  }
});
