import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_INTERVAL_MS,
  authorized,
  createTrigger,
  triggerHandler,
  triggerSecret,
} from '../server/reconcile-trigger.mts';

const secret = 's'.repeat(32);
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('the trigger is off without a secret and refuses a weak one', () => {
  for (const off of [undefined, '', '   '])
    assert.equal(triggerSecret({ RECONCILE_TRIGGER_SECRET: off }), null);
  assert.equal(triggerSecret({ RECONCILE_TRIGGER_SECRET: ' ' + secret + ' ' }), secret);
  for (const weak of [
    'short',
    's'.repeat(31),
    's'.repeat(257),
    's'.repeat(20) + ' ' + 's'.repeat(20),
  ])
    assert.throws(() => triggerSecret({ RECONCILE_TRIGGER_SECRET: weak }), /32 to 256/);
});

test('only the exact bearer secret is accepted', () => {
  assert.equal(authorized('Bearer ' + secret, secret), true);
  for (const bad of [
    undefined,
    '',
    secret,
    'Bearer ',
    'bearer ' + secret,
    'Bearer ' + secret + 'x',
  ])
    assert.equal(authorized(bad, secret), false);
});

test('one pass at a time, at most one a minute, and the last result is reported', async () => {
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

test('the handler starts nothing without the secret and answers 202 with it', () => {
  let started = 0;
  const handler = triggerHandler(secret, () => {
    started++;
    return { status: 'started', lastPass: null };
  });
  const sent = {};
  const res = {
    status(code) {
      sent.code = code;
      return this;
    },
    json(body) {
      sent.body = body;
    },
  };
  const request = (header) => ({ get: () => header });
  assert.throws(() => handler(request(undefined), res), { status: 401, code: 'INVALID_TOKEN' });
  assert.throws(() => handler(request('Bearer wrong'), res), { status: 401 });
  assert.equal(started, 0);
  handler(request('Bearer ' + secret), res);
  assert.equal(started, 1);
  assert.deepEqual(sent, { code: 202, body: { status: 'started', lastPass: null } });
});
