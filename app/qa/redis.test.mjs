import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { createClient } from 'redis';
import { redisConfig, createRedisThrottle } from '../server/redis.mts';

test('real Redis enforces one atomic limit across independent clients', async () => {
  const config = redisConfig();
  assert.ok(config && process.env.CARE_CIRCLE_STAGE === 'synthetic-qa');
  const a = createRedisThrottle(config);
  const b = createRedisThrottle(config);
  const inspect = createClient({ url: config.url, socket: { reconnectStrategy: false } });
  inspect.on('error', () => {});
  const address = 'synthetic-shared-client';
  try {
    await inspect.connect();
    assert.equal(await a.health(), true);
    assert.equal(await b.health(), true);
    const results = await Promise.allSettled(
      Array.from({ length: 40 }, (_, i) => (i % 2 ? a : b).throttle(address)),
    );
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 30);
    const rejected = results.filter((r) => r.status === 'rejected');
    assert.equal(rejected.length, 10);
    assert.ok(rejected.every((r) => r.reason.status === 429));
    const ttl = await inspect.pTTL(a.key(address));
    assert.ok(ttl > 0 && ttl <= 60000);
    await a.throttle('independent-client');
    await inspect.pExpire(a.key(address), 1);
    await new Promise((resolve) => setTimeout(resolve, 30));
    await b.throttle(address);
    assert.equal(await inspect.get(a.key(address)), '1');
  } finally {
    a.close();
    b.close();
    if (inspect.isOpen) inspect.destroy();
  }
});

test('Redis connection failure is unavailable, not an allow decision', async () => {
  const config = redisConfig();
  assert.ok(config);
  const socket = createServer((connection) => connection.destroy());
  await new Promise((resolve) => socket.listen(0, '127.0.0.1', resolve));
  const service = createRedisThrottle({
    ...config,
    url: 'redis://127.0.0.1:' + socket.address().port,
  });
  try {
    assert.equal(await service.health(), false);
    await assert.rejects(service.throttle('synthetic-outage'), {
      status: 503,
      code: 'DEPENDENCY_UNAVAILABLE',
    });
  } finally {
    service.close();
    await new Promise((resolve) => socket.close(resolve));
  }
});
