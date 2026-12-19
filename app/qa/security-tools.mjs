import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { reviewZap } from './zap-policy.mjs';

const images = {
  gitleaks: 'ghcr.io/gitleaks/gitleaks:v8.30.1',
  semgrep: 'semgrep/semgrep:1.189.0',
  trivy: 'ghcr.io/aquasecurity/trivy:0.77.0',
  zap: 'ghcr.io/zaproxy/zaproxy:stable',
};
const volume = (path, target, readOnly = false) => [
  '--mount',
  'type=bind,source=' + path + ',target=' + target + (readOnly ? ',readonly' : ''),
];

function localDocker() {
  const env = { ...process.env };
  delete env.DOCKER_HOST;
  delete env.DOCKER_CONTEXT;
  const result = spawnSync(
    'docker',
    ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'],
    {
      env,
      encoding: 'utf8',
      timeout: 10000,
    },
  );
  return result.status === 0 && /^(unix:\/\/|npipe:\/\/)/.test(result.stdout.trim());
}

function pull(stage, name) {
  const image = images[name];
  if (!stage(name + '-image', 'docker', ['pull', image], undefined, 240000)) return false;
  return stage(name + '-identity', 'docker', [
    'image',
    'inspect',
    '--format',
    '{{json .RepoDigests}}',
    image,
  ]);
}

export async function scanSourceSecurity({ stage, root, unavailable, mongoImage, real = false }) {
  if (!localDocker()) {
    unavailable('security-scanners', 'A local Docker engine is required.');
    return;
  }
  const source = mkdtempSync(join(tmpdir(), 'carecircle-security-'));
  try {
    const repo = resolve(root, '..');
    const shallow = spawnSync('git', ['-C', repo, 'rev-parse', '--is-shallow-repository'], {
      encoding: 'utf8',
      timeout: 10000,
    });
    if (shallow.status !== 0 || shallow.stdout.trim() !== 'false') {
      unavailable(
        'gitleaks-history',
        'Full Git history is required; shallow checkouts are refused.',
      );
      return;
    }
    if (
      !stage('security-source', 'git', [
        'clone',
        '--no-local',
        '--no-hardlinks',
        '--no-checkout',
        repo,
        source,
      ])
    ) {
      unavailable('source-scans', 'Could not isolate committed sources.');
      return;
    }
    const head = spawnSync('git', ['-C', repo, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
      timeout: 10000,
    });
    if (head.status !== 0 || !/^[a-f0-9]{40}$/.test(head.stdout.trim())) {
      unavailable('source-scans', 'Could not resolve committed revision.');
      return;
    }
    if (
      !stage('security-checkout', 'git', ['-C', source, 'checkout', '--detach', head.stdout.trim()])
    ) {
      unavailable('source-scans', 'Could not check out committed revision.');
      return;
    }
    // A fresh Git clone never copies ignored local credentials, build outputs or node_modules.
    if (pull(stage, 'gitleaks')) {
      stage(
        'gitleaks-history',
        'docker',
        [
          'run',
          '--rm',
          '--network',
          'none',
          ...volume(source, '/src', true),
          '--env',
          'GIT_CONFIG_COUNT=1',
          '--env',
          'GIT_CONFIG_KEY_0=safe.directory',
          '--env',
          'GIT_CONFIG_VALUE_0=/src',
          images.gitleaks,
          'git',
          '--redact=100',
          '--no-banner',
          '--gitleaks-ignore-path',
          '/src/.gitleaksignore',
          '--log-opts=--all',
          '/src',
        ],
        undefined,
        240000,
      );
      stage(
        'gitleaks-tree',
        'docker',
        [
          'run',
          '--rm',
          '--network',
          'none',
          ...volume(source, '/src', true),
          '--env',
          'GIT_CONFIG_COUNT=1',
          '--env',
          'GIT_CONFIG_KEY_0=safe.directory',
          '--env',
          'GIT_CONFIG_VALUE_0=/src',
          images.gitleaks,
          'dir',
          '--redact=100',
          '--no-banner',
          '--gitleaks-ignore-path',
          '/src/.gitleaksignore',
          '/src',
        ],
        undefined,
        240000,
      );
    } else unavailable('gitleaks', 'Scanner image unavailable.');
    if (pull(stage, 'semgrep')) {
      stage(
        'sast-semgrep',
        'docker',
        [
          'run',
          '--rm',
          '--network',
          'none',
          ...volume(source, '/src', true),
          '--env',
          'GIT_CONFIG_COUNT=1',
          '--env',
          'GIT_CONFIG_KEY_0=safe.directory',
          '--env',
          'GIT_CONFIG_VALUE_0=/src',
          '--workdir',
          '/src',
          images.semgrep,
          'semgrep',
          'scan',
          '--config',
          '/src/security/semgrep.yml',
          '--metrics=off',
          '--disable-version-check',
          '--error',
          '--strict',
          '--json',
          '/src/app/server',
          '/src/app/src',
        ],
        undefined,
        240000,
      );
    } else unavailable('sast-semgrep', 'Scanner image unavailable.');
    if (pull(stage, 'trivy')) {
      const options = ['--severity', 'HIGH,CRITICAL', '--exit-code', '1', '--format', 'json'];
      // Keep the scanner cache inside its disposable container, not the host source tree.
      stage(
        'trivy-filesystem',
        'docker',
        [
          'run',
          '--rm',
          ...volume(source, '/src', true),
          images.trivy,
          'fs',
          '--scanners',
          'vuln,misconfig',
          ...options,
          '/src/app',
        ],
        undefined,
        300000,
      );
      const archive = join(source, 'qa-mongo-image.tar');
      if (
        mongoImage &&
        stage(
          'mongo-image-export',
          'docker',
          ['image', 'save', '--output', archive, mongoImage],
          undefined,
          180000,
        )
      ) {
        stage(
          'trivy-mongo-image',
          'docker',
          [
            'run',
            '--rm',
            ...volume(archive, '/qa-mongo-image.tar', true),
            images.trivy,
            'image',
            '--input',
            '/qa-mongo-image.tar',
            '--scanners',
            'vuln',
            ...options,
          ],
          undefined,
          300000,
        );
      } else if (!real)
        unavailable('trivy-mongo-image', 'The actual QA MongoDB image could not be exported.');
    } else unavailable('trivy', 'Scanner image unavailable.');
  } finally {
    try {
      rmSync(source, { recursive: true, force: true });
    } catch {
      unavailable('security-cleanup', 'Could not remove the isolated source clone.');
    }
  }
}

// Scan the exact locally built image without exposing the Docker socket to Trivy.
export function scanExternalImage({ stage, unavailable, name, image }) {
  const folder = mkdtempSync(join(tmpdir(), 'carecircle-image-'));
  try {
    const archive = join(folder, 'image.tar');
    if (
      !stage(
        name + '-image-export',
        'docker',
        ['image', 'save', '--output', archive, image],
        undefined,
        180000,
      )
    ) {
      unavailable('trivy-' + name + '-image', 'External QA image export failed.');
      return false;
    }
    return stage(
      'trivy-' + name + '-image',
      'docker',
      [
        'run',
        '--rm',
        ...volume(archive, '/qa-image.tar', true),
        images.trivy,
        'image',
        '--input',
        '/qa-image.tar',
        '--scanners',
        'vuln',
        '--severity',
        'HIGH,CRITICAL',
        '--exit-code',
        '1',
        '--format',
        'json',
      ],
      undefined,
      300000,
    );
  } finally {
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch {
      unavailable(name + '-image-cleanup', 'Could not remove the isolated image archive.');
    }
  }
}

export async function scanLiveSecurity({ stage, report, url, run, unavailable }) {
  if (!/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(url ?? '') || !localDocker()) {
    unavailable('dast-zap', 'Only the disposable loopback QA server can be scanned.');
    return;
  }
  try {
    const health = await fetch(url + '/health/live', {
      signal: AbortSignal.timeout(3000),
      redirect: 'error',
    });
    if (!health.ok || health.headers.get('x-carecircle-qa-run') !== run)
      throw new Error('Wrong QA run');
  } catch {
    unavailable('dast-zap', 'QA server identity could not be verified.');
    return;
  }
  if (!pull(stage, 'zap')) {
    unavailable('dast-zap', 'Scanner image unavailable.');
    return;
  }
  const output = join(report, 'zap');
  mkdirSync(output, { recursive: true, mode: 0o777 });
  // Host networking reaches the loopback API on Linux and opted-in Docker Desktop.
  // No real credentials, active attack mode or remote URL is supplied.
  stage(
    'dast-zap',
    'docker',
    [
      'run',
      '--rm',
      '--network',
      'host',
      '--user',
      '0',
      ...volume(output, '/zap/wrk'),
      images.zap,
      'zap-baseline.py',
      '-t',
      url,
      '-m',
      '1',
      '-T',
      '5',
      '-J',
      'zap.json',
      '-r',
      'zap.html',
      '-z',
      '-config spider.maxDepth=3',
    ],
    undefined,
    420000,
    (status) =>
      reviewZap(status, JSON.parse(readFileSync(join(output, 'zap.json'), 'utf8')), url, (asset) =>
        readFileSync(join('dist', 'assets', asset), 'utf8'),
      ),
  );
}
