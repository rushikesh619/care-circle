import { createClient } from 'redis';
import { createHmac } from 'node:crypto';
import { Fault, ensure } from './rules.mts';

export type AuthThrottle = (address: string | undefined) => Promise<void>;

export function redisConfig(env: NodeJS.ProcessEnv = process.env) {
  if (env.REDIS_ENABLED === undefined || env.REDIS_ENABLED === 'false') return null;
  const fail = () => new Error('Redis requires an explicit isolated loopback configuration.');
  const url = env.REDIS_URL;
  const match = /^redis:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(url ?? '');
  if (
    env.REDIS_ENABLED !== 'true' ||
    !url ||
    !match ||
    Number(match[1]) > 65535 ||
    typeof env.JWT_SECRET !== 'string' ||
    Buffer.byteLength(env.JWT_SECRET) < 32
  )
    throw fail();
  const stage = env.CARE_CIRCLE_STAGE;
  const run = env.CARE_CIRCLE_QA_RUN;
  if (stage === 'synthetic-qa' && env.NODE_ENV === 'test' && /^[a-f0-9]{32}$/.test(run ?? ''))
    return { url, namespace: 'carecircle:qa:' + run, secret: env.JWT_SECRET };
  if (stage === 'synthetic-atlas')
    return { url, namespace: 'carecircle:synthetic', secret: env.JWT_SECRET };
  throw fail();
}

const script = [
  "local n = redis.call('INCR', KEYS[1])",
  "if n == 1 then redis.call('PEXPIRE', KEYS[1], 60000) end",
  'return n',
].join('\n');

export function createRedisThrottle(config: NonNullable<ReturnType<typeof redisConfig>>) {
  const client = createClient({
    url: config.url,
    disableOfflineQueue: true,
    socket: { connectTimeout: 1000, reconnectStrategy: false },
    commandOptions: { timeout: 1000, rejectInFlight: true },
  });
  // Errors are deliberately not logged: connection details must not leak.
  client.on('error', () => {});
  let connecting: Promise<void> | undefined;
  async function ready() {
    if (client.isReady) return;
    connecting ??= client
      .connect()
      .then(() => undefined)
      .finally(() => {
        connecting = undefined;
      });
    await connecting;
  }
  function key(address: string | undefined) {
    const hash = createHmac('sha256', config.secret)
      .update(address ?? 'unknown')
      .digest('hex');
    return config.namespace + ':auth-ip:' + hash;
  }
  const throttle: AuthThrottle = async (address) => {
    let count: unknown;
    try {
      await ready();
      count = await client.eval(script, { keys: [key(address)], arguments: [] });
    } catch {
      throw new Fault(503, 'DEPENDENCY_UNAVAILABLE');
    }
    ensure(
      typeof count === 'number' && Number.isSafeInteger(count) && count > 0,
      503,
      'DEPENDENCY_UNAVAILABLE',
    );
    ensure(count <= 30, 429, 'RATE_LIMITED');
  };
  return {
    throttle,
    key,
    async health() {
      try {
        await ready();
        return (await client.ping()) === 'PONG';
      } catch {
        return false;
      }
    },
    close() {
      if (client.isOpen) client.destroy();
    },
  };
}
