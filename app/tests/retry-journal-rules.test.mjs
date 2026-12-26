import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checklistCommand,
  expiredRetry,
  journalIdentity,
  retryLifetime,
} from '../src/retry-journal-rules.mts';
const id = 'a'.repeat(24),
  sid = 'b'.repeat(24);
const command = {
  path: '/tasks/' + id + '/checklist/' + sid,
  method: 'PATCH',
  body: { assignmentVersion: 1, isDone: true, clientOccurredAt: '2026-01-01T00:00:00.000Z' },
  version: 1,
  key: '12345678-1234-4234-8234-123456789abc',
  group: id,
};
test('durable journal accepts only exact supported checklist request and preserves key/version/body', () => {
  const checked = checklistCommand(command);
  assert.deepEqual(checked, command);
  assert.notEqual(checked, command);
  assert.notEqual(checked.body, command.body);
});
test('durable journal refuses arbitrary requests, payloads and invalid identity', () => {
  assert.equal(journalIdentity(id + ':' + sid), true);
  for (const x of [null, id, id + ':' + sid + ':extra', 'token:secret'])
    assert.equal(journalIdentity(x), false);
  for (const x of [
    null,
    { ...command, path: '/documents/' + id },
    { ...command, method: 'POST' },
    { ...command, key: 'not-a-key' },
    { ...command, version: 0 },
    { ...command, group: 'other' },
    { ...command, token: 'secret' },
    { ...command, body: { ...command.body, note: 'private' } },
    { ...command, body: { ...command.body, isDone: 'true' } },
    { ...command, body: { ...command.body, assignmentVersion: 0 } },
    { ...command, body: { ...command.body, clientOccurredAt: 'invalid' } },
  ])
    assert.equal(checklistCommand(x), null);
});
test('durable journal expiration is fail closed at seven days or invalid clock', () => {
  const now = Date.now();
  assert.equal(expiredRetry(now, now), false);
  assert.equal(expiredRetry(now - retryLifetime + 1, now), false);
  assert.equal(expiredRetry(now - retryLifetime, now), true);
  for (const x of [null, NaN, now + 1, 'invalid']) assert.equal(expiredRetry(x, now), true);
});
const batch = {
  ...command,
  path: '/tasks/' + id + '/checklist',
  body: {
    assignmentVersion: 1,
    items: [
      { id: sid, isDone: true },
      { id: id, isDone: false },
    ],
    clientOccurredAt: '2026-01-01T00:00:00.000Z',
  },
};
test('durable journal accepts exact batch checklist saves', () => {
  const checked = checklistCommand(batch);
  assert.deepEqual(checked, batch);
  assert.notEqual(checked.body.items, batch.body.items);
  for (const x of [
    { ...batch, body: { ...batch.body, isDone: true } },
    { ...batch, body: { ...batch.body, items: [] } },
    { ...batch, body: { ...batch.body, items: [{ id: sid, isDone: 'true' }] } },
    { ...batch, body: { ...batch.body, items: [{ id: sid, isDone: true, label: 'x' }] } },
    {
      ...batch,
      body: {
        ...batch.body,
        items: [
          { id: sid, isDone: true },
          { id: sid.toUpperCase(), isDone: false },
        ],
      },
    },
    {
      ...batch,
      body: {
        ...batch.body,
        items: Array.from({ length: 101 }, () => ({ id: sid, isDone: true })),
      },
    },
    { ...batch, path: '/tasks/' + id + '/checklists' },
  ])
    assert.equal(checklistCommand(x), null);
});
