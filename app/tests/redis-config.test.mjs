import test from 'node:test';
import assert from 'node:assert/strict';
import { redisConfig, createRedisThrottle } from '../server/redis.mts';

const env = {
  REDIS_ENABLED: 'true',
  REDIS_URL: 'redis://127.0.0.1:6379',
  CARE_CIRCLE_STAGE: 'synthetic-qa',
  CARE_CIRCLE_QA_RUN: '0123456789abcdef0123456789abcdef',
  NODE_ENV: 'test',
  JWT_SECRET: 'fictional-qa-key-not-for-any-real-environment',
};

test('Redis is opt-in and isolated to the synthetic environment', () => {
  assert.equal(redisConfig({}), null);
  assert.equal(redisConfig({ REDIS_ENABLED: 'false' }), null);
  assert.equal(redisConfig(env).namespace, 'carecircle:qa:' + env.CARE_CIRCLE_QA_RUN);
  assert.equal(
    redisConfig({ ...env, CARE_CIRCLE_STAGE: 'synthetic-atlas' }).namespace,
    'carecircle:synthetic',
  );
  for (const port of [1, 6379, 65535]) {
    const url = 'redis://127.0.0.1:' + port;
    assert.equal(redisConfig({ ...env, REDIS_URL: url }).url, url);
  }
  for (const patch of [
    { REDIS_ENABLED: 'yes' },
    { REDIS_URL: 'redis://example.test:6379' },
    { REDIS_URL: 'redis://127.0.0.1:65536' },
    { REDIS_URL: 'redis://127.0.0.1:99999' },
    { REDIS_URL: 'redis://127.0.0.1:0' },
    { REDIS_URL: 'redis://127.0.0.1:00001' },
    { REDIS_URL: 'redis://127.0.0.1:6379/1' },
    { CARE_CIRCLE_STAGE: 'production' },
    { CARE_CIRCLE_QA_RUN: 'bad' },
    { NODE_ENV: 'production' },
    { JWT_SECRET: 'short' },
  ]) {
    assert.throws(() => redisConfig({ ...env, ...patch }), /isolated loopback/);
  }
});

test('rate limiter keys are opaque, deterministic and isolated by run', () => {
  const a = createRedisThrottle(redisConfig(env));
  const b = createRedisThrottle(redisConfig({ ...env, CARE_CIRCLE_QA_RUN: 'a'.repeat(32) }));
  try {
    assert.equal(a.key('127.0.0.1'), a.key('127.0.0.1'));
    assert.ok(!a.key('127.0.0.1').includes('127.0.0.1'));
    assert.notEqual(a.key('127.0.0.1'), b.key('127.0.0.1'));
    assert.notEqual(a.key(undefined), a.key('127.0.0.1'));
  } finally {
    a.close();
    b.close();
  }
});
