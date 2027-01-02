import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import {
  mkdirSync,
  appendFileSync,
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
import { qaTargets, selectTarget, targetNeedsCloud } from './targets.mjs';
import { failureBlocks } from './failure-blocks.mjs';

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
  releaseSlot,
  slotUnsafe = false,
  browserProcess,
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
const mode = process.argv.includes('--local')
  ? 'local'
  : process.argv.includes('--real')
    ? 'real'
    : (process.env.QA_INFRA_MODE ?? 'real');
const real = mode === 'real';
const target = selectTarget(process.argv.slice(2), process.env.QA_MODULE);
const performanceEnabled = process.env.QA_ENABLE_PERFORMANCE === 'true';
const qaEnv = {
  ...childEnv,
  NODE_ENV: 'test',
  CARE_CIRCLE_STAGE: 'synthetic-qa',
  CARE_CIRCLE_QA_RUN: run,
  JWT_SECRET: randomBytes(48).toString('hex'),
  VAULT_ENABLED: 'false',
  VAULT_CLEANUP_ENABLED: 'false',
  SWAGGER_ENABLED: 'true',
  QA_ENABLE_PERFORMANCE: String(performanceEnabled),
};

/**
 * The mocked browser suite runs in four browser engines here. It took 3 to 5 minutes at 172 tests
 * and once hit the default 5-minute stage limit with every test so far passing; at 240 tests it
 * took 9 minutes and at 312 almost 12. At 384 it passed the 15-minute limit with every test so far
 * passing (321 done, WebKit being the slowest). At 452 it took between 13 and 22 minutes depending
 * on the runner, so it got 40. At 572 it took between 19 and 37 minutes on three runs of the same
 * day, so it got 60. At 700 it took 34.6 minutes on one run and 51.5 on a slow runner the same
 * day, so it gets 75. Playwright's own per-test timeout still stops a test that hangs.
 */
const MOCKED_BROWSER_LIMIT_MS = 4500000;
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
  if (result.error?.code === 'ETIMEDOUT') slotUnsafe = true;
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
  if (real && env.QA_INFRA_MODE === 'real') {
    console.log(name + ': ' + (ok ? 'PASS' : 'FAIL') + ' (private log)');
    if (name === 'atlas-connectivity') {
      const diagnostic =
        /^ATLAS_DIAGNOSTIC (connect|hello|index-verify|write|rollback) (PASS|FAIL)(?: code=[0-9]{1,6} category=[a-z-]+)?$/;
      for (const line of content.split(/\r?\n/)) if (diagnostic.test(line)) console.log(line);
    }
  } else console.log((ok ? '' : failureBlocks(content)) + content.slice(-3500));
  rows.push({
    name,
    status: ok ? 'PASS' : 'FAIL',
    seconds: Math.round((Date.now() - started) / 100) / 10,
    log,
  });
  return ok;
}
// Stream browser downloads and OS package installation while they execute.
function stopBrowserInstall() {
  const pid = browserProcess?.pid;
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { timeout: 10000 });
    } else process.kill(-pid, 'SIGKILL');
  } catch {
    // The installer may already have exited.
  }
}
async function browserInstall(cli) {
  const name = 'browser-install';
  const log = name + '.log';
  const path = join(report, log);
  const started = Date.now();
  console.log('\n=== ' + name + ' ===');
  writeFileSync(path, '');
  const child = spawn(
    process.execPath,
    [
      cli,
      'install',
      ...(process.platform === 'linux' ? ['--with-deps'] : []),
      'chromium',
      'firefox',
      'webkit',
    ],
    {
      cwd: root,
      env: { ...childEnv, PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT: '60000' },
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  browserProcess = child;
  const capture = (chunk) => {
    appendFileSync(path, chunk);
    process.stdout.write(chunk);
  };
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);
  let timedOut = false;
  let failed = false;
  const deadline = setTimeout(() => {
    timedOut = true;
    capture(Buffer.from('\nBrowser installation exceeded its 10-minute deadline.\n'));
    stopBrowserInstall();
  }, 600000);
  const heartbeat = setInterval(() => {
    console.log(
      'Browser installation elapsed seconds: ' + Math.round((Date.now() - started) / 1000),
    );
  }, 30000);
  let code;
  try {
    code = await new Promise((resolve) => {
      child.once('error', () => {
        failed = true;
        capture(Buffer.from('\nBrowser installer could not start.\n'));
      });
      child.once('close', resolve);
    });
  } finally {
    clearInterval(heartbeat);
    clearTimeout(deadline);
    browserProcess = undefined;
  }
  const ok = code === 0 && !timedOut && !failed;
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
function deferred(name, reason) {
  const log = name + '.log';
  writeFileSync(join(report, log), reason + '\n');
  rows.push({ name, status: 'DEFERRED', seconds: 0, log });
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
async function startLocalDatabase(serviceEnv) {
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
  return (
    'mongodb://127.0.0.1:' +
    match[1] +
    '/carecircle_qa_' +
    run +
    '?replicaSet=qa&directConnection=true'
  );
}
async function isolatedStack(serviceEnv = {}) {
  const port = await freePort();
  Object.assign(qaEnv, serviceEnv, {
    PORT: String(port),
    QA_BASE_URL: 'http://127.0.0.1:' + port,
    ...(real ? {} : { MONGO_URI: await startLocalDatabase(serviceEnv) }),
  });
  if (!real && !nodeStage('mongo-init', ['qa/mongo-init.mjs'], qaEnv, 75000))
    throw new Error('Replica set initialization failed.');
  const serverEnv = { ...qaEnv };
  if (real && serviceEnv.QA_REAL_FAULT_DNS) {
    serverEnv.QA_REAL_FAULT_DNS = serviceEnv.QA_REAL_FAULT_DNS;
    serverEnv.VAULT_CLAMD_PORT = serviceEnv.QA_REAL_SCANNER_PROXY_PORT;
  } else if (serviceEnv.QA_PROXY_ENDPOINT) {
    const proxy = proxyClient(serviceEnv.QA_PROXY_ENDPOINT, serviceEnv.QA_PROXY_TOKEN, run);
    await proxy.create('mongo', '0.0.0.0:8668', container + ':27017');
    const uri = new URL(qaEnv.MONGO_URI);
    uri.port = serviceEnv.QA_MONGO_PROXY_PORT;
    serverEnv.MONGO_URI = uri.toString();
  }
  const fd = openSync(join(report, 'api-server.log'), 'w');
  try {
    const args =
      real && serviceEnv.QA_REAL_FAULT_DNS
        ? ['--import', './qa/cloud-dns.mjs', 'server/index.mjs']
        : ['server/index.mjs'];
    server = spawn(process.execPath, args, {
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
  stopBrowserInstall();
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
  const ok =
    rows.some((r) => r.status === 'PASS') &&
    rows.every((r) => ['PASS', 'DEFERRED'].includes(r.status));
  const data = {
    run,
    infrastructure: mode,
    module: target,
    retainedData: real && targetNeedsCloud(target),
    completedAt: new Date().toISOString(),
    status: ok ? 'PASS' : 'FAIL',
    totals,
    coverage: metrics,
    coverageFloors: { lines: 47, branches: 85, functions: 60 },
    testResults,
    performance: performanceEnabled ? (perf ? JSON.parse(perf[1]) : null) : { status: 'DEFERRED' },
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
    '<!doctype html><html lang="en"><meta charset="utf-8"><title>Ovi QA report</title><style>body{font:16px system-ui;max-width:950px;margin:40px auto;padding:20px;color:#182230}table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #ddd;padding:12px;text-align:left}.PASS{color:#067647}.FAIL,.BLOCKED{color:#b42318}pre{white-space:pre-wrap;background:#f4f5f6;padding:12px}</style><h1>Ovi automated QA</h1><h2 class="' +
    data.status +
    '">' +
    data.status +
    '</h2><p>Synthetic environment — not production acceptance. Infrastructure: ' +
    mode +
    '</p><table><thead><tr><th>Stage</th><th>Status</th><th>Seconds</th><th>Evidence</th></tr></thead><tbody>' +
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
function testSuite(name, timeout = 240000) {
  return nodeStage(
    name,
    [
      '--test',
      '--test-reporter=tap',
      '--test-reporter-destination=stdout',
      '--test-reporter=junit',
      '--test-reporter-destination=' + join(report, name + '-junit.xml'),
      'qa/' + name + '.test.mjs',
    ],
    qaEnv,
    timeout,
  );
}
async function targetBrowsers(mocked = false) {
  if (!npmStage('tooling-install', ['run', 'setup:dev'])) return false;
  if (!npmStage('tooling-audit', ['--prefix', 'tooling', 'audit', '--audit-level=high', '--json']))
    return false;
  const cli = join(root, 'tooling/node_modules/playwright/cli.js');
  if (!(await browserInstall(cli))) return false;
  if (mocked)
    return npmStage(
      'mocked-browser',
      ['run', 'test:e2e'],
      { ...childEnv, QA_CROSS_BROWSER: 'true' },
      MOCKED_BROWSER_LIMIT_MS,
    );
  return true;
}
function liveBrowser() {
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
}
async function runTarget() {
  if (!real) throw new Error('Targeted QA requires real mode; use explicit local full QA offline.');
  if (!npmStage('app-install', ['ci', '--no-audit', '--no-fund'])) return;
  if (target === 'quality') {
    npmStage('preflight', ['run', 'preflight']);
    npmStage('contracts', ['run', 'qa:contract']);
    npmStage('secret-patterns', ['run', 'qa:security']);
    nodeStage('traceability', ['qa/traceability.mjs']);
    nodeStage('contract-boundaries', ['--test', 'qa/contract-boundaries.test.mjs']);
    npmStage('dependency-audit', ['audit', '--audit-level=high', '--json']);
    return;
  }
  if (target === 'source-security') {
    await scanSourceSecurity({ stage, root, unavailable, mongoImage: null, real: true });
    return;
  }
  if (target === 'redis') {
    await testRedis({ stage, docker, nodeStage, unavailable, run, report, qaEnv });
    return;
  }
  if (target === 'mocked-browser') {
    await targetBrowsers(true);
    return;
  }
  if (target === 'browser' && !(await targetBrowsers())) return;
  if (!npmStage('build', ['run', 'build', '--', '--mode', 'qa'])) return;
  const { cloudEnvironment, atlasEnvironment, acquireDatabaseSlot } = await import(
    './infrastructure.mjs'
  );
  Object.assign(
    qaEnv,
    ['atlas', 'atlas-election'].includes(target)
      ? atlasEnvironment(process.env, run, target)
      : cloudEnvironment(process.env, run, target),
  );
  if (target === 'atlas') {
    nodeStage('atlas-connectivity', ['qa/atlas-probe.mjs'], qaEnv, 180000);
    return;
  }
  if (target === 'atlas-election') {
    unavailable('replica-failover', 'Atlas provider election requires an approved supported tier.');
    return;
  }
  if (target !== 'fixtures') releaseSlot = await acquireDatabaseSlot(qaEnv);
  const execute = async (serviceEnv = {}) => {
    if (target === 'fixtures') {
      Object.assign(qaEnv, serviceEnv);
      nodeStage('persistent-fixtures', ['qa/persistent-fixtures.mjs'], qaEnv, 300000);
      return;
    }
    await isolatedStack(serviceEnv);
    for (const suite of qaTargets[target]) {
      if (suite === 'auth-role-matrix' || suite === 'identity-lifecycle')
        authWindow('auth-window-before-' + suite);
      testSuite(suite, suite === 'distributed-recovery' ? 480000 : 360000);
    }
    if (target === 'browser') liveBrowser();
    if (target === 'dast')
      await scanLiveSecurity({ stage, report, url: qaEnv.QA_BASE_URL, run, unavailable });
    if (target === 'vault' || target === 'faults')
      nodeStage('data-evidence', ['qa/data-evidence.mjs'], qaEnv, 300000);
  };
  if (['vault', 'fixtures', 'faults'].includes(target)) {
    let exercised = false;
    await testExternalServices({
      stage,
      docker,
      nodeStage,
      report,
      qaEnv,
      run,
      unavailable,
      faults: target === 'faults',
      withServices: async (env) => {
        exercised = true;
        await execute(env);
      },
    });
    if (!exercised) unavailable('real-stack', 'Real storage preflight failed; no local fallback.');
  } else await execute();
}
async function runRealFull() {
  if (performanceEnabled) throw new Error('Performance testing remains deferred.');
  // Each module has its own persistent database and report; never mix destructive suites.
  for (const module of Object.keys(qaTargets)) {
    const env = { ...childEnv, QA_INFRA_MODE: 'real', QA_ENABLE_PERFORMANCE: 'false' };
    if (targetNeedsCloud(module)) {
      for (const name of [
        'MONGO_URI',
        'JWT_SECRET',
        'QA_ATLAS_HOST',
        'QA_RETAIN_DATA',
        'QA_ALLOW_DESTRUCTIVE',
        'VAULT_BUCKET',
        'QA_EXPECTED_BUCKET',
        'AWS_REGION',
        'AWS_ACCESS_KEY_ID',
        'AWS_SECRET_ACCESS_KEY',
        'AWS_SESSION_TOKEN',
      ])
        if (process.env[name] !== undefined) env[name] = process.env[name];
    }
    npmStage('module-' + module, ['run', 'qa:target', '--', '--module=' + module], env, 2100000);
  }
}
async function runFull() {
  if (!['local', 'real'].includes(mode)) throw new Error('Unknown QA infrastructure mode.');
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
  if (rows.some((row) => !['PASS', 'DEFERRED'].includes(row.status)))
    throw new Error('Mandatory quality checks failed; browser and integration stages not started.');
  let browsers = false;
  if (toolsInstalled) {
    npmStage('tooling-audit', ['--prefix', 'tooling', 'audit', '--audit-level=high', '--json']);
    const cli = join(root, 'tooling/node_modules/playwright/cli.js');
    browsers = await browserInstall(cli);
    if (browsers && installed)
      npmStage(
        'mocked-browser',
        ['run', 'test:e2e'],
        { ...childEnv, QA_CROSS_BROWSER: 'true' },
        MOCKED_BROWSER_LIMIT_MS,
      );
    else unavailable('mocked-browser', 'Browser or application installation failed.');
  } else unavailable('browser-checks', 'Tooling installation failed.');
  if (!browsers) throw new Error('Browser installation failed; inspect browser-install.log.');
  const context = docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']);
  if (real) {
    // Cloud QA never builds a disposable MongoDB image.
  } else if (context.status === 0 && /^(unix:\/\/|npipe:\/\/)/.test(context.stdout.trim())) {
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
    real,
  });
  if (installed && buildOk && (real || imageBuilt) && existsSync(join(root, 'dist/index.html'))) {
    await testRedis({ stage, docker, nodeStage, unavailable, run, report, qaEnv });
    if (real) {
      if (rows.some((row) => !['PASS', 'DEFERRED'].includes(row.status)))
        throw new Error('Pre-cloud quality gate failed. Real infrastructure was not contacted.');
      // Dependencies are installed; only the reviewed cloud stages inherit cloud credentials.
      const { cloudEnvironment } = await import('./infrastructure.mjs');
      Object.assign(qaEnv, cloudEnvironment(process.env, run));
      unavailable(
        'replica-failover',
        'Atlas provider failover requires a supported tier and approved provider control.',
      );
    } else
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
        if (performanceEnabled)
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
        if (real) nodeStage('persistent-fixtures', ['qa/persistent-fixtures.mjs'], qaEnv, 240000);
        if (serviceEnv.QA_VAULT_HTTP === 'true')
          nodeStage('data-evidence', ['qa/data-evidence.mjs'], qaEnv, 240000);
        else unavailable('data-evidence', 'Isolated storage unavailable.');
        // Last, so that it reads what the server wrote during every stage above.
        nodeStage('server-log', ['qa/server-log-check.mjs', join(report, 'api-server.log')]);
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
        if (performanceEnabled) unavailable('k6-performance', 'Isolated environment unavailable.');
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
      faults: real,
      withServices,
    });
    if (!exercised && !real) await withServices({});
    if (!exercised && real)
      unavailable('real-stack', 'Real storage preflight failed; no local fallback.');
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
}
try {
  if (!['local', 'real'].includes(mode)) throw new Error('Unknown QA infrastructure mode.');
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major !== 22 || minor < 18)
    throw new Error('Use Node 22.18+ (major 22) for the reproducible QA baseline.');
  if (!performanceEnabled)
    deferred('performance', 'Smoke, load, stress, spike and soak testing are on hold.');
  if (target === 'full' && real) await runRealFull();
  else if (target === 'full') await runFull();
  else await runTarget();
} catch (e) {
  unavailable('runner', e instanceof Error ? e.message : 'QA runner failed.');
} finally {
  if (!interrupted) {
    cleanup();
    if (releaseSlot) {
      try {
        for (
          let attempt = 0;
          server && server.exitCode === null && server.signalCode === null && attempt < 20;
          attempt++
        )
          await delay(100);
        const stopped = !server || server.exitCode !== null || server.signalCode !== null;
        const safe = stopped && !slotUnsafe;
        await releaseSlot(safe);
        if (!safe)
          unavailable('slot-release', 'QA lease retained after incomplete process cleanup.');
      } catch {
        unavailable('slot-release', 'Persistent QA lease release failed.');
      }
    }
    summary();
    if (real && qaEnv.QA_INFRA_MODE === 'real' && !['atlas', 'atlas-election'].includes(target)) {
      nodeStage('private-report', ['qa/publish-private-report.mjs'], qaEnv, 120000);
      summary();
    }
  }
}
