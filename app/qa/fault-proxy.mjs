import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

export const proxyImage =
  'ghcr.io/shopify/toxiproxy:2.13.0@sha256:9941f0357759e6c9bfe0ad45e20c415100505113da0f5c436cfd0a4d27579fdc';

export function mappedPort(docker, container, internal) {
  const mapped = docker(['port', container, internal + '/tcp']);
  const match = /^127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(mapped.stdout.trim());
  if (mapped.status !== 0 || !match || Number(match[1]) > 65535)
    throw new Error('Expected a loopback-only QA port.');
  return Number(match[1]);
}

export function proxyClient(endpoint, token, run) {
  if (
    !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(endpoint ?? '') ||
    Number(new URL(endpoint).port) > 65535 ||
    !/^[a-f0-9]{64}$/.test(token ?? '') ||
    !/^[a-f0-9]{32}$/.test(run ?? '')
  )
    throw new Error('Fault injection requires isolated QA configuration.');
  const names = { storage: 'storage-' + run, scanner: 'scanner-' + run, mongo: 'mongo-' + run };
  async function call(path, body, method = body === undefined ? 'GET' : 'POST') {
    const response = await fetch(endpoint + path, {
      method,
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error('QA proxy returned HTTP ' + response.status);
    return response.status === 204 ? null : response.json();
  }
  return {
    ready: () => call('/proxies'),
    async create(kind, listen, upstream) {
      if (!Object.hasOwn(names, kind)) throw new Error('Unknown QA fault target.');
      return call('/proxies', { name: names[kind], listen, upstream, enabled: true });
    },
    async withToxic(kind, type, milliseconds, action) {
      if (
        !Object.hasOwn(names, kind) ||
        !['latency', 'timeout'].includes(type) ||
        !Number.isInteger(milliseconds) ||
        milliseconds < 0 ||
        milliseconds > 5000
      )
        throw new Error('Unsupported isolated QA toxic.');
      const name = type + '-' + run;
      const path = '/proxies/' + names[kind] + '/toxics';
      const result = await call(path, {
        name,
        type,
        stream: 'downstream',
        toxicity: 1,
        attributes: { [type]: milliseconds },
      });
      try {
        if (result.name !== name || result.type !== type || result.stream !== 'downstream')
          throw new Error('QA proxy did not confirm the requested toxic.');
        return await action();
      } finally {
        await call(path + '/' + name, undefined, 'DELETE');
      }
    },
    async enabled(kind, enabled) {
      if (!Object.hasOwn(names, kind) || typeof enabled !== 'boolean')
        throw new Error('Unknown QA fault target.');
      const result = await call('/proxies/' + names[kind], { enabled });
      if (result.name !== names[kind] || result.enabled !== enabled)
        throw new Error('QA proxy did not confirm the requested state.');
    },
  };
}

export async function provisionProxy({ stage, docker, run, network, containers }) {
  if (!stage('toxiproxy-image', 'docker', ['pull', proxyImage], undefined, 300000))
    throw new Error('Toxiproxy image unavailable.');
  const name = 'carecircle-qa-proxy-' + run;
  const token = randomBytes(32).toString('hex');
  if (
    !stage(
      'toxiproxy-start',
      'docker',
      [
        'run',
        '--detach',
        '--rm',
        '--name',
        name,
        '--label',
        'carecircle.qa=' + run,
        '--network',
        network,
        '--publish',
        '127.0.0.1::8474',
        '--publish',
        '127.0.0.1::8666',
        '--publish',
        '127.0.0.1::8667',
        '--publish',
        '127.0.0.1::8668',
        '--env',
        'TOXIPROXY_AUTH_TOKEN=' + token,
        proxyImage,
      ],
      undefined,
      180000,
    )
  )
    throw new Error('Could not start isolated Toxiproxy.');
  containers.push(name);
  const endpoint = 'http://127.0.0.1:' + mappedPort(docker, name, 8474);
  const proxy = proxyClient(endpoint, token, run);
  const end = Date.now() + 30000;
  let ready = false;
  while (Date.now() < end) {
    try {
      await proxy.ready();
      ready = true;
      break;
    } catch {
      await delay(500);
    }
  }
  if (!ready) throw new Error('Toxiproxy did not become ready.');
  const anonymous = await fetch(endpoint + '/proxies', {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  if (![401, 403].includes(anonymous.status))
    throw new Error('QA proxy authentication is missing.');
  await proxy.create('storage', '0.0.0.0:8666', 'carecircle-qa-s3-' + run + ':5000');
  await proxy.create('scanner', '0.0.0.0:8667', 'carecircle-qa-clamav-' + run + ':3310');
  return {
    QA_PROXY_ENDPOINT: endpoint,
    QA_PROXY_TOKEN: token,
    QA_MONGO_PROXY_PORT: String(mappedPort(docker, name, 8668)),
    QA_S3_ENDPOINT: 'http://127.0.0.1:' + mappedPort(docker, name, 8666),
    VAULT_CLAMD_PORT: String(mappedPort(docker, name, 8667)),
  };
}
