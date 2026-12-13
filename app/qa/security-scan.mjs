import { spawnSync } from 'node:child_process';

// Scan committed source only; never read local ignored .env files or print matched secrets.
// A focused safeguard, not a substitute for a full history scanner or independent review.
const patterns = [
  'AKIA[0-9A-Z]{16}',
  'ASIA[0-9A-Z]{16}',
  'gh[pousr]_[A-Za-z0-9]{30,}',
  'github_pat_[A-Za-z0-9_]{40,}',
  '-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----',
];
const result = spawnSync(
  'git',
  ['grep', '-I', '-l', '-E', '-e', patterns.join('|'), 'HEAD', '--', '..'],
  { encoding: 'utf8', timeout: 30000 },
);
if (result.status === 1) console.log('Committed-source secret pattern checks passed.');
else if (result.status === 0) {
  console.error('Potential secret in committed files (contents suppressed):\n' + result.stdout);
  process.exitCode = 1;
} else {
  console.error('Secret scanner could not complete.');
  process.exitCode = 1;
}
