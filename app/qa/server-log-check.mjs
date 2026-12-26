// Checks the logging rules (docs/04, "Logging") against what the server really wrote during the
// regression run: every structured line is well formed, requests carry their id, and nothing
// that identifies a test account or looks like a secret appears anywhere in the output. Every
// QA account's address ends in @example.test, so one address in the log is a leak.
import { readFileSync } from 'node:fs';

const path = process.argv[2];
if (!path) throw new Error('Usage: node qa/server-log-check.mjs <api-server.log>');
const lines = readFileSync(path, 'utf8')
  .split('\n')
  .filter((line) => line.trim());

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const LEVELS = new Set(['debug', 'info', 'warn', 'error']);
const FORBIDDEN = [
  ['an e-mail address', /@example\.test/i],
  [
    'a field for typed text or a secret',
    /"(?:password|token|cookie|authorization|email|message|body|title|name)"\s*:/i,
  ],
  ['an access token', /eyJ[A-Za-z0-9_-]{10,}\./],
  ['a query string', /"route":"[^"]*\?/],
];
const problems = [],
  counts = {},
  plain = [];
const problem = (number, text) => problems.push('line ' + number + ': ' + text);

for (const [index, line] of lines.entries()) {
  const number = index + 1;
  for (const [what, pattern] of FORBIDDEN) if (pattern.test(line)) problem(number, 'holds ' + what);
  if (!line.startsWith('{')) {
    // Not from the logger: a runtime warning, for example. Counted and shown, not parsed.
    plain.push(line);
    continue;
  }
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    problem(number, 'is not valid JSON');
    continue;
  }
  if (Number.isNaN(Date.parse(entry.time))) problem(number, 'has no valid time');
  if (!LEVELS.has(entry.level)) problem(number, 'has no valid level');
  if (typeof entry.event !== 'string') problem(number, 'has no event');
  const key = entry.event + ' ' + entry.level;
  counts[key] = (counts[key] ?? 0) + 1;
  if (entry.event !== 'request') continue;
  if (!UUID.test(entry.requestId ?? '')) problem(number, 'request without a request id');
  if (typeof entry.route !== 'string' || !entry.route.startsWith('/'))
    problem(number, 'request without a route');
  if (!Number.isInteger(entry.durationMs)) problem(number, 'request without a duration');
  if (!entry.aborted && !Number.isInteger(entry.status))
    problem(number, 'request without a status');
  // Every API error leaves through the one error handler, which records its code.
  if (
    String(entry.route).startsWith('/api/') &&
    entry.status >= 400 &&
    typeof entry.code !== 'string'
  )
    problem(number, 'refused or failed API request without an error code');
}

const seen = (key) => (counts[key] ?? 0) > 0;
if (!seen('startup info')) problems.push('no start-up line was written');
if (!seen('request info')) problems.push('no successful request was logged');
if (!seen('request warn')) problems.push('no refused request was logged');

console.log('SERVER_LOG lines ' + lines.length + ', plain ' + plain.length);
for (const key of Object.keys(counts).sort()) console.log('SERVER_LOG ' + key + ': ' + counts[key]);
for (const line of plain.slice(0, 10)) console.log('SERVER_LOG plain: ' + line.slice(0, 200));
if (problems.length) {
  for (const text of problems.slice(0, 40)) console.error('SERVER_LOG problem: ' + text);
  console.error('SERVER_LOG problems: ' + problems.length);
  process.exitCode = 1;
} else console.log('SERVER_LOG ok');
