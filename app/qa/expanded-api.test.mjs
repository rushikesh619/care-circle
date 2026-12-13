import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import mongoose from 'mongoose';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { output } from '../server/contracts.mts';
import { baseUrl, fixture, qaDatabase } from './fixtures.mjs';

const rest = JSON.parse(readFileSync(new URL('../../contracts/openapi.json', import.meta.url)));
let db;
before(async () => {
  db = await qaDatabase();
});
after(async () => {
  await mongoose.disconnect();
});

async function request(path, token, options = {}) {
  const response = await fetch(baseUrl() + '/api/v2' + path, {
    method: options.method ?? 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
    headers: {
      Origin: baseUrl(),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(options.headers ?? {}),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const data = response.status === 204 ? null : await response.json();
  if (response.status >= 400) output('Error', data);
  return { status: response.status, data };
}

for (const [path, methods] of Object.entries(rest.paths)) {
  if (!methods.get || (Array.isArray(methods.get.security) && !methods.get.security.length))
    continue;
  const concrete = path.replace(/\{[^}]+\}/g, '000000000000000000000001');
  test('QA-AUTH ' + methods.get.operationId + ' requires credentials', async () => {
    for (const token of [undefined, 'invalid']) {
      const result = await request(concrete, token);
      assert.equal(result.status, 401);
      assert.equal(result.data.error.code, 'INVALID_TOKEN');
      assert.equal(Object.hasOwn(result.data, 'items'), false);
    }
  });
}

test('QA-RBAC-01 group and task isolation, recipient and assignment permissions', async () => {
  const f = await fixture(db);
  const other = await fixture(db);
  const { admin, caregiver, family, outsider } = f.actors;
  await db.collection('group_memberships').insertOne({
    groupId: f.group,
    userId: outsider.userId,
    role: 'CARE_RECIPIENT',
    relationLabel: 'Synthetic recipient',
    joinedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    version: 1,
  });
  await db
    .collection('care_groups')
    .updateOne({ _id: f.group }, { $inc: { activeMemberCount: 1 } });
  const path = '/groups/' + f.group + '/snapshot';
  for (const actor of [admin, caregiver, family, outsider]) {
    const response = await request(path, actor.token);
    assert.equal(response.status, 200);
    assert.equal(output('Snapshot', response.data).group.id, String(f.group));
    assert.equal((await request(path, other.actors.admin.token)).status, 403);
  }
  const task = '/tasks/' + f.task;
  for (const actor of [admin, caregiver, family, outsider])
    assert.equal((await request(task, actor.token)).status, 200);
  assert.equal((await request(task, other.actors.caregiver.token)).status, 403);
  const options = {
    method: 'PATCH',
    headers: { 'Idempotency-Key': randomUUID(), 'If-Match': '"1"' },
    body: { assignmentVersion: 1, isDone: true, clientOccurredAt: new Date().toISOString() },
  };
  for (const actor of [admin, family, outsider, other.actors.caregiver]) {
    assert.equal((await request(task + '/checklist/' + f.check, actor.token, options)).status, 403);
    assert.equal((await db.collection('tasks').findOne({ _id: f.task })).version, 1);
    assert.equal(await db.collection('outbox_events').countDocuments({ aggregateId: f.task }), 0);
  }
  assert.equal(
    (await request(task + '/checklist/' + f.check, caregiver.token, options)).status,
    200,
  );
  assert.equal((await db.collection('tasks').findOne({ _id: f.task })).version, 2);
  await db
    .collection('group_memberships')
    .updateOne({ groupId: f.group, userId: caregiver.userId }, { $set: { removedAt: new Date() } });
  assert.equal(
    (await request(task + '/checklist/' + f.check, caregiver.token, options)).status,
    403,
  );
});

test('QA-API-01 list boundaries, cursor integrity and pagination', async () => {
  const f = await fixture(db);
  const token = f.actors.admin.token;
  const path = '/groups/' + f.group + '/tasks';
  const original = await db.collection('tasks').findOne({ _id: f.task });
  const secondId = new mongoose.Types.ObjectId();
  await db
    .collection('tasks')
    .insertOne({ ...original, _id: secondId, title: 'Second synthetic task' });
  for (const limit of ['0', '101', '-1', '1.5', 'bad']) {
    assert.equal((await request(path + '?limit=' + limit, token)).status, 400);
  }
  const first = await request(path + '?limit=1', token);
  assert.equal(first.status, 200);
  assert.equal(first.data.items.length, 1);
  assert.ok(first.data.nextCursor);
  const next = await request(
    path + '?limit=1&cursor=' + encodeURIComponent(first.data.nextCursor),
    token,
  );
  assert.equal(next.status, 200);
  assert.equal(next.data.items.length, 1);
  assert.notEqual(first.data.items[0].id, next.data.items[0].id);
  assert.equal(next.data.nextCursor, null);
  assert.equal((await request(path + '?limit=100', token)).data.items.length, 2);
  assert.equal((await request(path + '?cursor=invalid', token)).status, 400);
  const replay = await request(
    path + '?cursor=' + encodeURIComponent(first.data.nextCursor),
    f.actors.caregiver.token,
  );
  assert.equal(replay.status, 400);
});

test('QA-API-02 expired sessions and malformed request bodies fail closed', async () => {
  const f = await fixture(db);
  const actor = f.actors.caregiver;
  const response = await fetch(baseUrl() + '/api/v2/auth/login', {
    method: 'POST',
    headers: { Origin: baseUrl(), 'Content-Type': 'application/json' },
    body: '{"identifier":',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, 400);
  output('Error', await response.json());
  await db
    .collection('sessions')
    .updateOne({ _id: actor.sid }, { $set: { expiresAt: new Date(0) } });
  assert.equal((await request('/groups', actor.token)).status, 401);
});

test('QA-API-03 live GET response schemas for seeded and empty collections', async (t) => {
  const f = await fixture(db);
  const other = await fixture(db);
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  const parameters = { groupId: f.group, taskId: f.task, medId: f.med };
  for (const [path, methods] of Object.entries(rest.paths)) {
    const schema = methods.get?.responses?.['200']?.content?.['application/json']?.schema;
    if (!schema || /\{(?:uploadId|docId|requestId)\}/.test(path)) continue;
    const concrete = path.replace(/\{([^}]+)\}/g, (_match, id) => String(parameters[id]));
    await t.test(methods.get.operationId, async () => {
      const result = await request(concrete, f.actors.admin.token);
      assert.equal(result.status, 200);
      const validate = ajv.compile({ ...schema, components: rest.components });
      assert.ok(validate(result.data), ajv.errorsText(validate.errors));
      if (path.includes('{groupId}')) {
        const denied = await request(concrete, other.actors.admin.token);
        assert.equal(denied.status, 403);
      }
    });
  }
});
