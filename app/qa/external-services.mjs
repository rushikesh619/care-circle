import { setTimeout as delay } from 'node:timers/promises';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { mappedPort, provisionProxy, provisionCloudProxy } from './fault-proxy.mjs';
import { scanExternalImage } from './security-tools.mjs';

function pingClamd(port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    let result = '';
    const finish = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(2000);
    socket.on('timeout', () => finish(false));
    socket.on('error', () => finish(false));
    socket.on('close', () => finish(false));
    socket.on('connect', () => socket.write('zPING\0'));
    socket.on('data', (data) => {
      result += data.toString('utf8');
      if (result.includes('\0') || result.length > 64) finish(result === 'PONG\0');
    });
  });
}

export async function testExternalServices({
  stage,
  docker,
  nodeStage,
  report,
  qaEnv,
  run,
  unavailable,
  withServices,
  faults = false,
}) {
  const real = qaEnv.QA_INFRA_MODE === 'real';
  const containers = [];
  const builtImages = [];
  const images = {
    ...(real ? {} : { s3: 'carecircle-qa-s3:' + run }),
    clamav: 'carecircle-qa-clamav:' + run,
    ...(!real || faults ? { toxiproxy: 'carecircle-qa-toxiproxy:' + run } : {}),
  };
  const network = 'carecircle-qa-net-' + run;
  let networkCreated = false;
  try {
    networkCreated = stage('external-network', 'docker', [
      'network',
      'create',
      '--label',
      'carecircle.qa=' + run,
      network,
    ]);
    if (!networkCreated) throw new Error('Could not create isolated service network.');
    let imagesReady = true;
    for (const [name, image] of Object.entries(images)) {
      if (
        !stage(
          name + '-image-build',
          'docker',
          ['build', '--pull', '--no-cache', '--tag', image, 'qa/images/' + name],
          undefined,
          600000,
        )
      ) {
        unavailable('trivy-' + name + '-image', 'External QA image unavailable.');
        imagesReady = false;
        continue;
      }
      builtImages.push(image);
      const identityArgs = ['image', 'inspect', '--format', '{{.Id}}', image];
      if (!stage(name + '-identity', 'docker', identityArgs))
        throw new Error('Image identity unavailable: ' + name);
      if (!scanExternalImage({ stage, unavailable, name, image })) imagesReady = false;
    }
    if (!imagesReady) throw new Error('External QA image security gate failed.');
    const ports = {};
    for (const name of real ? ['clamav'] : ['s3', 'clamav']) {
      const image = images[name];
      const container = 'carecircle-qa-' + name + '-' + run;
      const internal = name === 's3' ? 5000 : 3310;
      if (
        !stage(
          name + '-start',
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
            network,
            '--publish',
            '127.0.0.1::' + internal,
            ...(name === 'clamav' ? ['--env', 'CLAMAV_NO_FRESHCLAMD=true'] : []),
            image,
          ],
          undefined,
          180000,
        )
      )
        throw new Error('Could not start ' + name);
      containers.push(container);
      ports[name] = mappedPort(docker, container, internal);
    }
    const endpoint = real ? undefined : 'http://127.0.0.1:' + ports.s3;
    let ready = false;
    const until = Date.now() + 180000;
    while (Date.now() < until) {
      try {
        if (real && (await pingClamd(ports.clamav))) {
          ready = true;
          break;
        }
        if (real) {
          await delay(1000);
          continue;
        }
        const r = await fetch(endpoint + '/', {
          signal: AbortSignal.timeout(2000),
          redirect: 'error',
        });
        if (r.status < 500 && (await pingClamd(ports.clamav))) {
          ready = true;
          break;
        }
      } catch {
        /* startup */
      }
      await delay(1000);
    }
    if (!ready) throw new Error('Required storage or ClamAV did not become ready.');
    const serviceEnv = {
      ...qaEnv,
      ...(real ? {} : { QA_S3_ENDPOINT: endpoint }),
      VAULT_CLAMD_PORT: String(ports.clamav),
    };
    const storageReady = nodeStage(
      'vault-services',
      [
        '--test',
        '--test-reporter=tap',
        '--test-reporter-destination=stdout',
        '--test-reporter=junit',
        '--test-reporter-destination=' + join(report, 'vault-services-junit.xml'),
        'qa/vault-services.test.mjs',
      ],
      serviceEnv,
      240000,
    );
    if (storageReady) {
      if (real) {
        const proxyEnv = faults
          ? await provisionCloudProxy({
              stage,
              docker,
              run,
              containers,
              image: images.toxiproxy,
              env: serviceEnv,
            })
          : {};
        await withServices({ ...serviceEnv, ...proxyEnv, QA_VAULT_HTTP: 'true' });
        return;
      }
      let proxyEnv = {};
      try {
        proxyEnv = await provisionProxy({
          stage,
          docker,
          run,
          network,
          containers,
          image: images.toxiproxy,
        });
      } catch {
        unavailable('vault-faults', 'Isolated fault proxy unavailable.');
        unavailable('mongo-faults', 'Isolated fault proxy unavailable.');
      }
      await withServices({ ...serviceEnv, ...proxyEnv, QA_VAULT_HTTP: 'true' });
    } else {
      unavailable('vault-http', 'Storage service regression failed.');
      unavailable('vault-faults', 'Storage service regression failed.');
      unavailable('mongo-faults', 'Storage service regression failed.');
    }
  } catch (error) {
    unavailable(
      'vault-services',
      error instanceof Error ? error.message : 'External QA stack unavailable.',
    );
    unavailable('vault-http', 'External QA stack unavailable.');
    unavailable('vault-faults', 'External QA stack unavailable.');
    unavailable('mongo-faults', 'External QA stack unavailable.');
  } finally {
    for (const container of containers.reverse()) {
      const logs = docker(['logs', container]);
      writeFileSync(join(report, container + '.log'), (logs.stdout ?? '') + (logs.stderr ?? ''));
      if (docker(['rm', '-f', container]).status !== 0)
        unavailable(
          'external-cleanup-' + container,
          'Could not remove the run-specific container.',
        );
    }
    for (const image of builtImages) {
      if (docker(['image', 'rm', image], 30000).status !== 0)
        unavailable('external-image-cleanup', 'Could not remove run-specific image ' + image);
    }
    if (networkCreated && docker(['network', 'rm', network]).status !== 0)
      unavailable('external-network-cleanup', 'Could not remove the run-specific network.');
  }
}
