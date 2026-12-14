import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import {
  mkdirSync,
  writeFileSync,
  openSync,
  closeSync,
  readFileSync,
  copyFileSync,
  existsSync,
} from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { scanSourceSecurity, scanLiveSecurity } from './security-tools.mjs';
import { testExternalServices } from './external-services.mjs';
import { testRedis } from './redis-services.mjs';
import { proxyClient } from './fault-proxy.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
const run = randomBytes(16).toString('hex');
const report = join(
  root,
  'qa-results',
  new Date().toISOString().replace(/[:.]/g, '-') + '-' + run.slice(0, 8),
);
mkdirSync(report, { recursive: true });
const rows = [];
const npm = process.env.npm_execpath;
const container = 'carecircle-qa-' + run;
const mongoImage = 'carecircle-qa-mongo:' + run;
let server,
  containerStarted = false,
  imageBuilt = false,
  mongoNetworkAttached = false;
const childEnv = {};
// Do not inherit cloud credentials, application env, NODE_OPTIONS or an existing DB URI.
for (const name of [
  'PATH',
  'Path',
  'HOME',
  'USERPROFILE',
  'SystemRoot',
  'SYSTEMROOT',
  'WINDIR',
  'ComSpec',
  'TEMP',
  'TMP',
  'TMPDIR',
  'LOCALAPPDATA',
  'APPDATA',
  'ProgramFiles',
  'ProgramFiles(x86)',
  'CI',
  'LANG',
  'LC_ALL',
  'XDG_CACHE_HOME',
  'XDG_RUNTIME_DIR',
  'DOCKER_CONFIG',
  'PLAYWRIGHT_BROWSERS_PATH',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
])
  if (process.env[name] !== undefined) childEnv[name] = process.env[name];
Object.assign(childEnv, { HUSKY: '0', CI: 'true', FORCE_COLOR: '0', QA_REPORT_DIR: report });
const qaEnv = {
  ...childEnv,
  NODE_ENV: 'test',
  CARE_CIRCLE_STAGE: 'synthetic-qa',
  CARE_CIRCLE_QA_RUN: run,
  JWT_SECRET: randomBytes(48).toString('hex'),
  VAULT_ENABLED: 'false',
  VAULT_CLEANUP_ENABLED: 'false',
  SWAGGER_ENABLED: 'true',
};

function stage(name, command, args, env = childEnv, timeout = 300000, review) {
  const started = Date.now();
  const log = name + '.log';
  console.log('\n=== ' + name + ' ===');
  const result = spawnSync(command, args, {
    cwd: root,
    env,
    encoding: 'utf8',
    timeout,
    maxBuffer: 32 * 1024 * 1024,
  });
  let content =
    (result.stdout ?? '') +
    (result.stderr ?? '') +
    (result.error ? '\nProcess error: ' + result.error.code : '');
  let ok = result.status === 0 && !result.error;
  if (review && !result.error) {
    try {
      const decision = review(result.status);
      ok = decision.ok;
      content += '\nSecurity gate: ' + decision.message + '\n';
    } catch {
      ok = false;
      content += '\nSecurity gate: report missing or invalid.\n';
    }
  }
  writeFileSync(join(report, log), content);
  console.log(content.slice(-3500));
  rows.push({
    name,
    status: ok ? 'PASS' : 'FAIL',
    seconds: Math.round((Date.now() - started) / 100) / 10,
    log,
  });
  return ok;
}
function npmStage(name, args, env = childEnv, timeout) {
  if (!npm) throw new Error('Use npm run qa:full.');
  return stage(name, process.execPath, [npm, ...args], env, timeout);
}
function nodeStage(name, args, env = childEnv, timeout) {
  return stage(name, process.execPath, args, env, timeout);
}
// All local synthetic clients share a loopback source IP. Preserve the real 30/60s
// auth limit and let its complete window expire between independent auth-heavy suites.
// Do not clear server counters, bypass auth, retry failed assertions or modify app settings.
function authWindow(name) {
  return nodeStage(
    name,
    [
      '--input-type=module',
      '-e',
      "import { setTimeout } from 'node:timers/promises'; await setTimeout(61000); console.log('AUTH_WINDOW_ELAPSED_MS 61000');",
    ],
    childEnv,
    75000,
  );
}
function unavailable(name, reason) {
  const log = name + '.log';
  writeFileSync(join(report, log), reason + '\n');
  rows.push({ name, status: 'BLOCKED', seconds: 0, log });
}
function docker(args, timeout = 20000) {
  return spawnSync('docker', args, { cwd: root, env: childEnv, encoding: 'utf8', timeout });
}
async function eventually(predicate, message, timeout = 60000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await predicate()) return;
    await delay(1000);
  }
  throw new Error(message);
}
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
async function isolatedStack(serviceEnv = {}) {
  const context = docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']);
  if (context.status !== 0 || !/^(unix:\/\/|npipe:\/\/)/.test(context.stdout.trim()))
    throw new Error(
      'A running local Docker engine is required; remote Docker contexts are refused.',
    );
  if (
    !stage(
      'mongo-start',
      'docker',
      [
        'run',
        '--detach',
        '--rm',
        '--name',
        container,
        '--label',
        'carecircle.qa=' + run,
        ...(serviceEnv.QA_PROXY_ENDPOINT ? ['--network', 'carecircle-qa-net-' + run] : []),
        '--publish',
        '127.0.0.1::27017',
        '--tmpfs',
        '/data/db:uid=999,gid=999,mode=0700',
        '--tmpfs',
        '/data/configdb:uid=999,gid=999,mode=0700',
        '--cap-drop',
        'ALL',
        '--security-opt',
        'no-new-privileges',
        mongoImage,
        '--replSet',
        'qa',
        '--bind_ip_all',
      ],
      childEnv,
      300000,
    )
  )
    throw new Error('Could not start disposable MongoDB.');
  containerStarted = true;
  mongoNetworkAttached = Boolean(serviceEnv.QA_PROXY_ENDPOINT);
  const portResult = docker(['port', container, '27017/tcp']);
  const match = /^127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(portResult.stdout.trim());
  if (portResult.status !== 0 || !match)
    throw new Error('Expected an isolated loopback MongoDB port.');
  const port = await freePort();
  Object.assign(qaEnv, serviceEnv, {
    PORT: String(port),
    QA_BASE_URL: 'http://127.0.0.1:' + port,
    MONGO_URI:
      'mongodb://127.0.0.1:' +
      match[1] +
      '/carecircle_qa_' +
      run +
      '?replicaSet=qa&directConnection=true',
  });
  if (!nodeStage('mongo-init', ['qa/mongo-init.mjs'], qaEnv, 75000))
    throw new Error('Replica set initialization failed.');
  const serverEnv = { ...qaEnv };
  if (serviceEnv.QA_PROXY_ENDPOINT) {
    const proxy = proxyClient(serviceEnv.QA_PROXY_ENDPOINT, serviceEnv.QA_PROXY_TOKEN, run);
    await proxy.create('mongo', '0.0.0.0:8668', container + ':27017');
    const uri = new URL(qaEnv.MONGO_URI);
    uri.port = serviceEnv.QA_MONGO_PROXY_PORT;
    serverEnv.MONGO_URI = uri.toString();
  }
  const fd = openSync(join(report, 'api-server.log'), 'w');
  try {
    server = spawn(process.execPath, ['server/index.mjs'], {
      cwd: root,
      env: serverEnv,
      stdio: ['ignore', fd, fd],
    });
    server.on('error', () => {});
  } finally {
    closeSync(fd);
  }
  await eventually(async () => {
    if (server.exitCode !== null) throw new Error('QA API exited; inspect api-server.log.');
    try {
      const r = await fetch(qaEnv.QA_BASE_URL + '/health/live', {
        signal: AbortSignal.timeout(2000),
        redirect: 'error',
      });
      return (
        r.ok &&
        (await r.json()).stage === 'synthetic-qa' &&
        r.headers.get('x-carecircle-qa-run') === run
      );
    } catch {
      return false;
    }
  }, 'QA API did not become healthy.');
  rows.push({ name: 'isolated-stack', status: 'PASS', seconds: 0, log: 'api-server.log' });
}
function cleanup() {
  if (server && server.exitCode === null) server.kill();
  if (containerStarted) {
    const logs = docker(['logs', container]);
    writeFileSync(join(report, 'mongo-server.log'), (logs.stdout ?? '') + (logs.stderr ?? ''));
    const stopped = docker(['rm', '-f', container]);
    if (stopped.status !== 0)
      unavailable('cleanup', 'Automatic cleanup failed. Remove only container ' + container);
  }
  if (imageBuilt && docker(['image', 'rm', mongoImage], 30000).status !== 0)
    unavailable('image-cleanup', 'Could not remove the run-specific QA image.');
}
function summary() {
  const coverage = rows.find((r) => r.name === 'coverage');
  const coverageLog = coverage ? readFileSync(join(report, coverage.log), 'utf8') : '';
  const metrics =
    coverageLog
      .split('\n')
      .filter((l) => /all files\s*\|/i.test(l))
      .at(-1)
      ?.trim() ?? null;
  const performanceLog = existsSync(join(report, 'integration.log'))
    ? readFileSync(join(report, 'integration.log'), 'utf8')
    : '';
  const perf = performanceLog.match(/PERFORMANCE (\{[^\n]+\})/);
  const totals = rows.reduce((a, r) => ({ ...a, [r.status]: (a[r.status] ?? 0) + 1 }), {});
  const testResults = {};
  for (const name of [
    'unit',
    'integration',
    'mocked-browser',
    'live-browser',
    'vault-services',
    'vault-http',
    'vault-faults',
    'mongo-faults',
    'redis-integration',
    'expanded-api',
    'transaction-recovery',
    'business-journeys',
    'auth-role-matrix',
    'identity-lifecycle',
    'distributed-recovery',
    'contract-boundaries',
    'replica-failover',
  ]) {
    if (name === 'live-browser') {
      const combined = {};
      for (const project of ['desktop', 'mobile']) {
        const path = join(report, 'live-browser-' + project + '.log');
        if (!existsSync(path)) continue;
        const log = readFileSync(path, 'utf8');
        for (const key of ['passed', 'failed', 'skipped', 'flaky']) {
          const match = log.match(new RegExp('^\\s*(\\d+) ' + key + '\\b', 'm'));
          if (match) combined[key] = (combined[key] ?? 0) + Number(match[1]);
        }
      }
      testResults[name] = combined;
      continue;
    }
    if (!existsSync(join(report, name + '.log'))) continue;
    const log = readFileSync(join(report, name + '.log'), 'utf8');
    const counts = {};
    for (const key of ['tests', 'pass', 'fail', 'skipped']) {
      const match = log.match(new RegExp('^# ' + key + ' (\\d+)$', 'm'));
      if (match) counts[key] = Number(match[1]);
    }
    if (name.endsWith('browser')) {
      for (const key of ['passed', 'failed', 'skipped', 'flaky']) {
        const match = log.match(new RegExp('^\\s*(\\d+) ' + key + '\\b', 'm'));
        if (match) counts[key] = Number(match[1]);
      }
    }
    testResults[name] = counts;
  }
  const ok = rows.length > 0 && rows.every((r) => r.status === 'PASS');
  const data = {
    run,
    completedAt: new Date().toISOString(),
    status: ok ? 'PASS' : 'FAIL',
    totals,
    coverage: metrics,
    coverageFloors: { lines: 47, branches: 85, functions: 60 },
    testResults,
    performance: perf ? JSON.parse(perf[1]) : null,
    stages: rows,
  };
  writeFileSync(join(report, 'summary.json'), JSON.stringify(data, null, 2));
  const esc = (s) =>
    String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  const table = rows
    .map(
      (r) =>
        '<tr><td>' +
        esc(r.name) +
        '</td><td class="' +
        r.status +
        '">' +
        r.status +
        '</td><td>' +
        r.seconds +
        '</td><td><a href="' +
        esc(r.log) +
        '">Log</a></td></tr>',
    )
    .join('');
  const html =
    '<!doctype html><html lang="en"><meta charset="utf-8"><title>CareCircle QA report</title><style>body{font:16px system-ui;max-width:950px;margin:40px auto;padding:20px;color:#182230}table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #ddd;padding:12px;text-align:left}.PASS{color:#067647}.FAIL,.BLOCKED{color:#b42318}pre{white-space:pre-wrap;background:#f4f5f6;padding:12px}</style><h1>CareCircle automated QA</h1><h2 class="' +
    data.status +
    '">' +
    data.status +
    '</h2><p>Disposable synthetic environment — not production acceptance.</p><table><thead><tr><th>Stage</th><th>Status</th><th>Seconds</th><th>Evidence</th></tr></thead><tbody>' +
    table +
    '</tbody></table><h2>Coverage</h2><pre>' +
    esc(metrics ?? 'Not measured') +
    '</pre><p>Loaded-module unit coverage floors: 47% lines, 85% branches and 60% functions. Not whole-app coverage.</p><h2>Test counts</h2><pre>' +
    esc(JSON.stringify(data.testResults, null, 2)) +
    '</pre><h2>Load sample</h2><pre>' +
    esc(JSON.stringify(data.performance, null, 2)) +
    '</pre><p><a href="browser-report/index.html">Mocked browser HTML report</a> · <a href="live-browser-desktop-report/index.html">Live desktop report</a> · <a href="live-browser-mobile-report/index.html">Live mobile report</a> · <a href="summary.json">Machine-readable summary</a> · <a href="data-evidence/index.html">Synthetic database and S3 evidence</a></p></html>';
  writeFileSync(join(report, 'index.html'), html);
  copyFileSync(join(report, 'summary.json'), join(root, 'qa-results', 'latest.json'));
  console.log('\nQA ' + data.status + ': ' + report);
  process.exitCode = ok ? 0 : 1;
}
let interrupted = false;
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    interrupted = true;
    cleanup();
    unavailable('interrupted', 'QA run interrupted.');
    summary();
    process.exit(1);
  });
try {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major !== 22 || minor < 18)
    throw new Error('Use Node 22.18+ (major 22) for the reproducible QA baseline.');
  const installed = npmStage('app-install', ['ci', '--no-audit', '--no-fund']);
  const toolsInstalled = npmStage('tooling-install', ['run', 'setup:dev']);
  let buildOk = false;
  if (installed) {
    for (const [name, script] of [
      ['contract-drift', 'check:contracts'],
      ['syntax', 'check:syntax'],
      ['lint', 'lint'],
      ['format', 'format:check'],
      ['types', 'typecheck'],
      ['contracts', 'qa:contract'],
      ['secret-patterns', 'qa:security'],
    ])
      npmStage(name, ['run', script]);
    nodeStage('traceability', ['qa/traceability.mjs']);
    nodeStage('contract-boundaries', [
      '--test',
      '--test-reporter=tap',
      '--test-reporter-destination=stdout',
      '--test-reporter=junit',
      '--test-reporter-destination=' + join(report, 'contract-boundaries-junit.xml'),
      'qa/contract-boundaries.test.mjs',
    ]);
    nodeStage('unit', [
      '--test',
      '--test-reporter=tap',
      '--test-reporter-destination=stdout',
      '--test-reporter=junit',
      '--test-reporter-destination=' + join(report, 'unit-junit.xml'),
      'tests/*.test.mjs',
      '../prototype/domain.test.mjs',
    ]);
    npmStage('coverage', ['run', 'test:coverage:gate']);
    buildOk = npmStage('build', ['run', 'build', '--', '--mode', 'qa']);
    npmStage('dependency-audit', ['audit', '--audit-level=high', '--json']);
  } else unavailable('application-checks', 'Application installation failed.');
  let browsers = false;
  if (toolsInstalled) {
    npmStage('tooling-audit', ['--prefix', 'tooling', 'audit', '--audit-level=high', '--json']);
    const cli = join(root, 'tooling/node_modules/playwright/cli.js');
    browsers = nodeStage(
      'browser-install',
      [
        cli,
        'install',
        ...(process.platform === 'linux' ? ['--with-deps'] : []),
        'chromium',
        'firefox',
        'webkit',
      ],
      childEnv,
      600000,
    );
    if (browsers && installed)
      npmStage(
        'mocked-browser',
        ['run', 'test:e2e'],
        { ...childEnv, QA_CROSS_BROWSER: 'true' },
        300000,
      );
    else unavailable('mocked-browser', 'Browser or application installation failed.');
  } else unavailable('browser-checks', 'Tooling installation failed.');
  const context = docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']);
  if (context.status === 0 && /^(unix:\/\/|npipe:\/\/)/.test(context.stdout.trim())) {
    imageBuilt = stage(
      'mongo-image-build',
      'docker',
      ['build', '--no-cache', '--tag', mongoImage, join(root, 'qa/mongo')],
      childEnv,
      600000,
    );
  } else unavailable('mongo-image-build', 'A local Docker engine is required.');
  await scanSourceSecurity({
    stage,
    root,
    unavailable,
    mongoImage: imageBuilt ? mongoImage : null,
  });
  if (installed && buildOk && imageBuilt && existsSync(join(root, 'dist/index.html'))) {
    await testRedis({ stage, docker, nodeStage, unavailable, run, report, qaEnv });
    nodeStage(
      'replica-failover',
      [
        '--test',
        '--test-reporter=tap',
        '--test-reporter-destination=stdout',
        '--test-reporter=junit',
        '--test-reporter-destination=' + join(report, 'replica-failover-junit.xml'),
        'qa/replica-failover.test.mjs',
      ],
      { ...qaEnv, QA_MONGO_IMAGE: mongoImage },
      300000,
    );
    let exercised = false;
    const withServices = async (serviceEnv) => {
      exercised = true;
      try {
        await isolatedStack(serviceEnv);
        if (serviceEnv.QA_VAULT_HTTP === 'true')
          nodeStage(
            'vault-http',
            [
              '--test',
              '--test-reporter=tap',
              '--test-reporter-destination=stdout',
              '--test-reporter=junit',
              '--test-reporter-destination=' + join(report, 'vault-http-junit.xml'),
              'qa/vault-http.test.mjs',
            ],
            qaEnv,
            240000,
          );
        if (serviceEnv.QA_PROXY_ENDPOINT)
          nodeStage(
            'vault-faults',
            [
              '--test',
              '--test-reporter=tap',
              '--test-reporter-destination=stdout',
              '--test-reporter=junit',
              '--test-reporter-destination=' + join(report, 'vault-faults-junit.xml'),
              'qa/vault-faults.test.mjs',
            ],
            qaEnv,
            240000,
          );
        if (serviceEnv.QA_PROXY_ENDPOINT)
          nodeStage(
            'mongo-faults',
            [
              '--test',
              '--test-reporter=tap',
              '--test-reporter-destination=stdout',
              '--test-reporter=junit',
              '--test-reporter-destination=' + join(report, 'mongo-faults-junit.xml'),
              'qa/mongo-faults.test.mjs',
            ],
            qaEnv,
            240000,
          );
        nodeStage(
          'integration',
          [
            '--test',
            '--test-reporter=tap',
            '--test-reporter-destination=stdout',
            '--test-reporter=junit',
            '--test-reporter-destination=' + join(report, 'integration-junit.xml'),
            'qa/integration.test.mjs',
          ],
          qaEnv,
          240000,
        );
        for (const suite of [
          'expanded-api',
          'transaction-recovery',
          'business-journeys',
          'auth-role-matrix',
          'identity-lifecycle',
        ]) {
          if (suite === 'auth-role-matrix') authWindow('auth-window-before-role-matrix');
          if (suite === 'identity-lifecycle') authWindow('auth-window-before-identity-lifecycle');
          nodeStage(
            suite,
            [
              '--test',
              '--test-reporter=tap',
              '--test-reporter-destination=stdout',
              '--test-reporter=junit',
              '--test-reporter-destination=' + join(report, suite + '-junit.xml'),
              'qa/' + suite + '.test.mjs',
            ],
            qaEnv,
            240000,
          );
        }
        nodeStage(
          'distributed-recovery',
          [
            '--test',
            '--test-reporter=tap',
            '--test-reporter-destination=stdout',
            '--test-reporter=junit',
            '--test-reporter-destination=' + join(report, 'distributed-recovery-junit.xml'),
            'qa/distributed-recovery.test.mjs',
          ],
          qaEnv,
          360000,
        );
        nodeStage(
          'k6-performance',
          ['qa/k6-run.mjs'],
          {
            ...qaEnv,
            QA_API_PID: String(server.pid),
            QA_PERFORMANCE_PROFILE: process.env.QA_PERFORMANCE_PROFILE ?? 'smoke',
          },
          8500000,
        );
        if (browsers) {
          // Both browser projects share the actual API's 30 requests/minute IP limit.
          // Isolate auth-heavy suites by a full cooldown, not by resetting counters.
          for (const project of ['desktop', 'mobile']) {
            authWindow('auth-window-before-live-' + project);
            nodeStage(
              'live-browser-' + project,
              [
                join(root, 'tooling/node_modules/playwright/cli.js'),
                'test',
                '--config',
                'tooling/playwright.live.config.mjs',
                '--project',
                'live-' + project,
              ],
              { ...qaEnv, QA_LIVE_PROJECT: project },
              420000,
            );
          }
        } else unavailable('live-browser', 'Browser installation failed.');
        await scanLiveSecurity({ stage, report, url: qaEnv.QA_BASE_URL, run, unavailable });
        if (serviceEnv.QA_VAULT_HTTP === 'true')
          nodeStage('data-evidence', ['qa/data-evidence.mjs'], qaEnv, 240000);
        else unavailable('data-evidence', 'Isolated storage unavailable.');
      } catch (e) {
        if (serviceEnv.QA_VAULT_HTTP === 'true')
          unavailable('vault-http', 'Isolated API unavailable.');
        if (serviceEnv.QA_PROXY_ENDPOINT) unavailable('vault-faults', 'Isolated API unavailable.');
        unavailable('isolated-stack', e instanceof Error ? e.message : 'Isolated stack failed.');
        unavailable('integration', 'Isolated environment unavailable.');
        unavailable('expanded-api', 'Isolated environment unavailable.');
        unavailable('transaction-recovery', 'Isolated environment unavailable.');
        unavailable('business-journeys', 'Isolated environment unavailable.');
        unavailable('auth-role-matrix', 'Isolated environment unavailable.');
        unavailable('identity-lifecycle', 'Isolated environment unavailable.');
        unavailable('distributed-recovery', 'Isolated environment unavailable.');
        unavailable('k6-performance', 'Isolated environment unavailable.');
        unavailable('live-browser', 'Isolated environment unavailable.');
        unavailable('dast-zap', 'Isolated environment unavailable.');
        unavailable('data-evidence', 'Isolated environment unavailable.');
        if (serviceEnv.QA_PROXY_ENDPOINT) unavailable('mongo-faults', 'Isolated API unavailable.');
      } finally {
        if (mongoNetworkAttached) {
          const result = docker(['network', 'disconnect', 'carecircle-qa-net-' + run, container]);
          if (result.status !== 0)
            unavailable('mongo-network-cleanup', 'Could not detach QA MongoDB.');
          else mongoNetworkAttached = false;
        }
      }
    };
    await testExternalServices({
      stage,
      docker,
      nodeStage,
      report,
      qaEnv,
      run,
      unavailable,
      withServices,
    });
    if (!exercised) await withServices({});
  } else {
    unavailable('vault-services', 'Fresh application and QA MongoDB builds required.');
    unavailable('vault-http', 'Fresh application and QA MongoDB builds required.');
    unavailable('vault-faults', 'Fresh application and QA MongoDB builds required.');
    unavailable('mongo-faults', 'Fresh application and QA MongoDB builds required.');
    unavailable(
      'integration-and-live-browser',
      'Fresh application and QA MongoDB builds required.',
    );
    unavailable('dast-zap', 'Fresh application and QA MongoDB builds required.');
    unavailable('data-evidence', 'Fresh application and QA MongoDB builds required.');
  }
} catch (e) {
  unavailable('runner', e instanceof Error ? e.message : 'QA runner failed.');
} finally {
  if (!interrupted) {
    cleanup();
    summary();
  }
}
