import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { resolveSrv } from 'node:dns/promises';
import { createServer } from 'node:net';

export function mappedPort(docker, container, internal) {
  const mapped = docker(['port', container, internal + '/tcp']);
  const match = /^127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(mapped.stdout.trim());
  if (mapped.status !== 0 || !match || Number(match[1]) > 65535)
    throw new Error('Expected a loopback-only QA port.');
  return Number(match[1]);
}

export function proxyClient(endpoint, token, run, groupConfig = process.env.QA_REAL_FAULT_NAMES) {
  if (
    !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(endpoint ?? '') ||
    Number(new URL(endpoint).port) > 65535 ||
    !/^[a-f0-9]{64}$/.test(token ?? '') ||
    !/^[a-f0-9]{32}$/.test(run ?? '')
  )
    throw new Error('Fault injection requires isolated QA configuration.');
  const names = {
    storage: ['storage-' + run],
    scanner: ['scanner-' + run],
    mongo: ['mongo-' + run],
  };
  if (groupConfig) {
    const groups = JSON.parse(groupConfig);
    for (const kind of Object.keys(names)) {
      const values = groups[kind];
      if (
        !Array.isArray(values) ||
        !values.length ||
        values.length > 16 ||
        values.some((name) => !new RegExp('^' + kind + '-[0-9]+-' + run + '$').test(name))
      )
        throw new Error('Invalid real QA proxy group.');
      names[kind] = values;
    }
  }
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
      return call('/proxies', { name: names[kind][0], listen, upstream, enabled: true });
    },
    async withToxic(kind, type, milliseconds, action) {
      if (
        !Object.hasOwn(names, kind) ||
        !['latency', 'timeout', 'bandwidth'].includes(type) ||
        !Number.isInteger(milliseconds) ||
        milliseconds < 0 ||
        milliseconds > 5000
      )
        throw new Error('Unsupported isolated QA toxic.');
      const name = type + '-' + run;
      const installed = [];
      try {
        for (const proxyName of names[kind]) {
          const path = '/proxies/' + proxyName + '/toxics';
          const result = await call(path, {
            name,
            type,
            stream: 'downstream',
            toxicity: 1,
            attributes: type === 'bandwidth' ? { rate: milliseconds } : { [type]: milliseconds },
          });
          installed.push(path);
          if (result.name !== name || result.type !== type || result.stream !== 'downstream')
            throw new Error('QA proxy did not confirm the requested toxic.');
        }
        return await action();
      } finally {
        await Promise.all(installed.map((path) => call(path + '/' + name, undefined, 'DELETE')));
      }
    },
    async enabled(kind, enabled) {
      if (!Object.hasOwn(names, kind) || typeof enabled !== 'boolean')
        throw new Error('Unknown QA fault target.');
      for (const name of names[kind]) {
        const result = await call('/proxies/' + name, { enabled });
        if (result.name !== name || result.enabled !== enabled)
          throw new Error('QA proxy did not confirm the requested state.');
      }
    },
  };
}

export async function provisionProxy({ stage, docker, run, network, containers, image }) {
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
        image,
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

// Linux-hosted QA only: raw TCP forwarding to the actual SRV members and S3 HTTPS endpoints.
// The API alone receives the DNS overrides; validation clients keep their independent connections.
export async function provisionCloudProxy({ stage, run, containers, image, env }) {
  if (process.platform !== 'linux' || env.QA_INFRA_MODE !== 'real')
    throw new Error('Real network fault testing requires an isolated Linux runner.');
  const srv = await resolveSrv('_mongodb._tcp.' + env.QA_ATLAS_HOST);
  if (!srv.length || srv.length > 12) throw new Error('Unexpected Atlas topology.');
  const targets = srv.map(({ name, port }) => {
    const host = name.toLowerCase().replace(/\.$/, '');
    if (!host.endsWith('.mongodb.net') || !port || port > 65535)
      throw new Error('Unexpected Atlas SRV target.');
    return { kind: 'mongo', host, port };
  });
  const endpoint = 's3.' + env.AWS_REGION + '.amazonaws.com';
  targets.push(
    { kind: 'storage', host: env.VAULT_BUCKET + '.' + endpoint, port: 443 },
    { kind: 'storage', host: endpoint, port: 443 },
  );
  const names = { mongo: [], storage: [], scanner: [] };
  const dns = {};
  const token = randomBytes(32).toString('hex');
  async function freePort() {
    const socket = createServer();
    await new Promise((resolve, reject) => {
      socket.once('error', reject);
      socket.listen(0, '127.0.0.1', resolve);
    });
    const port = socket.address().port;
    await new Promise((resolve) => socket.close(resolve));
    return port;
  }
  const port = await freePort();
  const scannerPort = await freePort();
  const container = 'carecircle-qa-cloud-proxy-' + run;
  if (
    !stage(
      'cloud-proxy-start',
      'docker',
      [
        'run',
        '--detach',
        '--rm',
        '--name',
        container,
        '--label',
        'carecircle.qa=' + run,
        '--network',
        'host',
        '--user',
        '0',
        '--cap-drop',
        'ALL',
        '--cap-add',
        'NET_BIND_SERVICE',
        '--security-opt',
        'no-new-privileges',
        '--env',
        'TOXIPROXY_AUTH_TOKEN=' + token,
        image,
        '-host=127.0.0.1',
        '-port=' + port,
      ],
      undefined,
      180000,
    )
  )
    throw new Error('Could not start cloud fault proxy.');
  containers.push(container);
  const base = 'http://127.0.0.1:' + port;
  async function request(path, body) {
    const response = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error('Cloud proxy control unavailable.');
    return response.json();
  }
  let ready = false;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      await request('/proxies');
      ready = true;
      break;
    } catch {
      await delay(500);
    }
  }
  if (!ready) throw new Error('Cloud proxy readiness failed.');
  const anonymous = await fetch(base + '/proxies', { signal: AbortSignal.timeout(5000) });
  if (![401, 403].includes(anonymous.status))
    throw new Error('Cloud proxy authentication missing.');
  async function add(kind, listen, upstream) {
    const name = kind + '-' + names[kind].length + '-' + run;
    const result = await request('/proxies', { name, listen, upstream, enabled: true });
    if (result.name !== name || !result.enabled) throw new Error('Cloud proxy not confirmed.');
    names[kind].push(name);
  }
  for (const [index, { kind, host, port }] of targets.entries()) {
    if (Object.hasOwn(dns, host)) throw new Error('Duplicate cloud proxy target.');
    const address = '127.77.' + Number.parseInt(run.slice(0, 2), 16) + '.' + (index + 2);
    await add(kind, address + ':' + port, host + ':' + port);
    dns[host] = address;
  }
  await add('scanner', '127.0.0.1:' + scannerPort, '127.0.0.1:' + env.VAULT_CLAMD_PORT);
  return {
    QA_PROXY_ENDPOINT: base,
    QA_PROXY_TOKEN: token,
    QA_REAL_FAULT_NAMES: JSON.stringify(names),
    QA_REAL_FAULT_DNS: JSON.stringify(dns),
    QA_REAL_SCANNER_PROXY_PORT: String(scannerPort),
  };
}
