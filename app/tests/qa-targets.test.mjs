import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { qaTargets, selectTarget, targetNeedsCloud, databaseSlot } from '../qa/targets.mjs';

test('target selection rejects unknown and duplicate modules without full-suite fallback', () => {
  assert.equal(selectTarget([], undefined), 'full');
  assert.equal(selectTarget([], 'atlas'), 'atlas');
  assert.equal(selectTarget(['--module=vault'], 'atlas'), 'vault');
  assert.throws(() => selectTarget(['--module=typo']));
  assert.throws(() => selectTarget(['--module=']));
  assert.throws(() => selectTarget(['--module=atlas', '--module=vault']));
  assert.throws(() => selectTarget(['--module=constructor']));
});

test('independent targets exclude performance and isolate cloud credentials', () => {
  assert.equal(targetNeedsCloud('atlas'), true);
  assert.equal(targetNeedsCloud('redis'), false);
  assert.equal(targetNeedsCloud('source-security'), false);
  assert.equal(targetNeedsCloud('mocked-browser'), false);
  assert.equal(targetNeedsCloud('full'), true);
  assert.ok(
    Object.values(qaTargets)
      .flat()
      .every((suite) => !suite.includes('performance')),
  );
});

test('process-only fault DNS preserves the selected host and rejects an unmapped cloud host', () => {
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      './qa/cloud-dns.mjs',
      '--input-type=module',
      '-e',
      "import assert from 'node:assert/strict'; import {lookup} from 'node:dns'; import {promisify} from 'node:util'; const resolve=promisify(lookup); assert.deepEqual(await resolve('example.mongodb.net',{all:true}),[{address:'127.77.1.2',family:4}]); await assert.rejects(resolve('unknown.mongodb.net'),{code:'EHOSTUNREACH'});",
    ],
    {
      cwd: new URL('../', import.meta.url),
      env: {
        ...process.env,
        NODE_ENV: 'test',
        CARE_CIRCLE_STAGE: 'synthetic-qa',
        QA_INFRA_MODE: 'real',
        QA_ALLOW_DESTRUCTIVE: 'true',
        CARE_CIRCLE_QA_RUN: 'a'.repeat(32),
        QA_REAL_FAULT_DNS: JSON.stringify({ 'example.mongodb.net': '127.77.1.2' }),
      },
      encoding: 'utf8',
      timeout: 10000,
    },
  );
  assert.equal(result.status, 0, result.stderr);
});

test('persistent QA database slots are finite and separate from manual data', () => {
  assert.equal(databaseSlot('api'), 'functional');
  assert.equal(databaseSlot('auth'), 'auth');
  assert.equal(databaseSlot('recovery'), 'recovery');
  assert.equal(databaseSlot('vault'), 'vault');
  assert.equal(databaseSlot('faults'), 'faults');
  assert.throws(() => databaseSlot('full'));
  assert.throws(() => databaseSlot('synthetic'));
});
