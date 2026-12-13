import { join } from 'node:path';
import { mappedPort } from './fault-proxy.mjs';
import { scanExternalImage } from './security-tools.mjs';

export async function testRedis({ stage, docker, nodeStage, unavailable, run, report, qaEnv }) {
  const image = 'carecircle-qa-redis:' + run;
  const name = 'carecircle-qa-redis-' + run;
  let built = false;
  let started = false;
  try {
    built = stage(
      'redis-image-build',
      'docker',
      ['build', '--pull', '--no-cache', '--tag', image, 'qa/images/redis'],
      undefined,
      300000,
    );
    if (!built || !scanExternalImage({ stage, unavailable, name: 'redis', image }))
      throw new Error('Redis image security gate failed.');
    started = stage('redis-start', 'docker', [
      'run',
      '--detach',
      '--rm',
      '--name',
      name,
      '--label',
      'carecircle.qa=' + run,
      '--publish',
      '127.0.0.1::6379',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges',
      image,
      '--save',
      '',
      '--appendonly',
      'no',
      '--protected-mode',
      'no',
      '--bind',
      '0.0.0.0',
    ]);
    if (!started) throw new Error('Redis startup failed.');
    let ready = false;
    for (let i = 0; i < 30; i++) {
      const ping = docker(['exec', name, 'redis-cli', 'ping']);
      if (ping.status === 0 && ping.stdout.trim() === 'PONG') {
        ready = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (!ready) throw new Error('Redis did not become ready.');
    const env = {
      ...qaEnv,
      REDIS_ENABLED: 'true',
      REDIS_URL: 'redis://127.0.0.1:' + mappedPort(docker, name, 6379),
    };
    nodeStage(
      'redis-integration',
      [
        '--test',
        '--test-reporter=tap',
        '--test-reporter-destination=stdout',
        '--test-reporter=junit',
        '--test-reporter-destination=' + join(report, 'redis-junit.xml'),
        'qa/redis.test.mjs',
      ],
      env,
      60000,
    );
  } catch (error) {
    unavailable('redis-integration', error instanceof Error ? error.message : 'Redis QA failed.');
  } finally {
    if (started && docker(['rm', '-f', name]).status !== 0)
      unavailable('redis-cleanup', 'Could not remove QA Redis container.');
    if (built && docker(['image', 'rm', image], 30000).status !== 0)
      unavailable('redis-image-cleanup', 'Could not remove QA Redis image.');
  }
}
