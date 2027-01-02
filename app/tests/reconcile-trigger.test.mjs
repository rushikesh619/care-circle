import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_INTERVAL_MS,
  createTrigger,
  triggerEnabled,
  triggerHandler,
} from '../server/reconcile-trigger.mts';

const settle = () => new Promise((resolve) => setImmediate(resolve));

test('the link exists only on a hosted deployment outside QA', () => {
  assert.equal(triggerEnabled(true, { CARE_CIRCLE_STAGE: 'synthetic-atlas' }), true);
  assert.equal(triggerEnabled(false, { CARE_CIRCLE_STAGE: 'synthetic-atlas' }), false);
  assert.equal(triggerEnabled(true, { CARE_CIRCLE_STAGE: 'synthetic-qa' }), false);
});

test('one pass at a time, at most one per interval, and the last result is reported', async () => {
  let time = 0,
    runs = 0,
    finish;
  const trigger = createTrigger(
    () => {
      runs++;
      return new Promise((resolve, reject) => (finish = { resolve, reject }));
    },
    () => time,
  );
  assert.deepEqual(trigger(), { status: 'started', lastPass: null });
  time += MIN_INTERVAL_MS * 3;
  assert.deepEqual(trigger(), { status: 'running', lastPass: null });
  finish.resolve(true);
  await settle();
  assert.deepEqual(trigger(), { status: 'started', lastPass: 'ok' });
  finish.resolve(false);
  await settle();
  assert.deepEqual(trigger(), { status: 'recent', lastPass: 'failed' });
  time += MIN_INTERVAL_MS;
  assert.equal(trigger().status, 'started');
  finish.reject(new Error('spawn failed'));
  await settle();
  // A failed pass never blocks the next one.
  time += MIN_INTERVAL_MS;
  assert.deepEqual(trigger(), { status: 'started', lastPass: 'failed' });
  assert.equal(runs, 4);
});

test('a flood of calls starts one pass, and a five-minute schedule always gets one', async () => {
  let time = 0,
    runs = 0;
  const trigger = createTrigger(
    () => {
      runs++;
      return Promise.resolve(true);
    },
    () => time,
  );
  for (let i = 0; i < 1000; i++) {
    trigger();
    if (i % 100 === 0) await settle();
  }
  assert.equal(runs, 1);
  assert.ok(MIN_INTERVAL_MS < 5 * 60_000);
  time += 5 * 60_000;
  assert.equal(trigger().status, 'started');
});

test('the handler needs no token, reads nothing from the request and returns only the state', () => {
  const state = { status: 'started', lastPass: null },
    sent = [];
  const untouchable = new Proxy({}, { get: () => assert.fail('request was read') });
  triggerHandler(() => state)(untouchable, { json: (body) => sent.push(body) });
  assert.deepEqual(sent, [state]);
});
