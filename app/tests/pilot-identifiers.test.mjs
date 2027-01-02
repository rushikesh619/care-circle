import test from 'node:test';
import assert from 'node:assert/strict';
import {
  closedPolicy,
  environmentPolicy,
  isDomain,
  isMailbox,
  parsePilotAllowlist,
  policyAllows,
} from '../server/pilot-identifiers.mts';
import { identifier, challengeHash, keyedHash, resetCodeHash } from '../server/identity.mts';

test('fictional @example.test addresses are always allowed; real ones are closed by default', () => {
  assert.equal(policyAllows(closedPolicy, 'alex@example.test'), true);
  assert.equal(policyAllows(closedPolicy, 'alex@gmail.com'), false);
  assert.equal(identifier(' Alex@EXAMPLE.test ', closedPolicy), 'alex@example.test');
  assert.throws(
    () => identifier('alex@gmail.com', closedPolicy),
    (error) => error.status === 422 && error.code === 'SYNTHETIC_IDENTIFIER_REQUIRED',
  );
});

test('allowlist admits exact invited addresses and @domain entries, normalized', () => {
  const policy = parsePilotAllowlist(' Priya@Gmail.com, @Family.example.org ,, ');
  assert.deepEqual([...policy.addresses], ['priya@gmail.com']);
  assert.deepEqual([...policy.domains], ['family.example.org']);
  assert.equal(identifier(' PRIYA@gmail.com ', policy), 'priya@gmail.com');
  assert.equal(identifier('anyone@family.example.org', policy), 'anyone@family.example.org');
  for (const rejected of [
    'other@gmail.com',
    'anyone@sub.family.example.org',
    'anyone@example.org',
    'priya@gmail.com.evil.test',
  ])
    assert.throws(() => identifier(rejected, policy), undefined, rejected);
});

test('allowlist cannot admit malformed mailboxes even through a domain entry', () => {
  const policy = parsePilotAllowlist('@family.example.org');
  for (const malformed of [
    '.dot@family.example.org',
    'dot.@family.example.org',
    'two..dots@family.example.org',
    'a@b@family.example.org',
    'space here@family.example.org',
    'x'.repeat(65) + '@family.example.org',
    '"quoted"@family.example.org',
  ])
    assert.equal(policyAllows(policy, malformed), false, malformed);
});

test('allowlist parsing rejects invalid entries and oversized lists', () => {
  for (const value of ['not-an-email', '@localhost', '@-bad.example', 'a@b', '@123.456'])
    assert.throws(() => parsePilotAllowlist(value), /CARE_CIRCLE_PILOT_EMAILS/, value);
  const many = Array.from({ length: 201 }, (_, i) => 'user' + i + '@example.org').join(',');
  assert.throws(() => parsePilotAllowlist(many), /at most 200/);
  assert.equal(parsePilotAllowlist(undefined), closedPolicy);
  assert.equal(parsePilotAllowlist('   '), closedPolicy);
  assert.equal(parsePilotAllowlist('@example.test').domains.size, 0);
});

test('mailbox and domain syntax helpers', () => {
  assert.equal(isDomain('mail.example.org'), true);
  assert.equal(isDomain('example'), false);
  assert.equal(isDomain('a-.example.org'), false);
  assert.equal(isDomain('example.123'), false);
  assert.equal(isMailbox("o'brien+care@example.org"), true);
  assert.equal(isMailbox('@example.org'), false);
  assert.equal(isMailbox('a'.repeat(64) + '@' + 'b'.repeat(190) + '.org'), false);
});

test('environment policy is parsed once per distinct value', () => {
  const first = environmentPolicy({ CARE_CIRCLE_PILOT_EMAILS: 'a@example.org' });
  assert.equal(environmentPolicy({ CARE_CIRCLE_PILOT_EMAILS: 'a@example.org' }), first);
  const next = environmentPolicy({ CARE_CIRCLE_PILOT_EMAILS: 'b@example.org' });
  assert.notEqual(next, first);
  assert.equal(next.addresses.has('b@example.org'), true);
  assert.equal(environmentPolicy({}), closedPolicy);
});

test('challenge hash keeps previously stored verification and reset hashes valid', () => {
  const key = 'k'.repeat(32);
  assert.equal(
    challengeHash('SYNTHETIC_VERIFY', key, 'a@example.test', '12345678'),
    keyedHash(key, 'a@example.test:12345678'),
  );
  assert.equal(
    challengeHash('SYNTHETIC_PASSWORD_RESET', key, 'a@example.test', '12345678'),
    resetCodeHash(key, 'a@example.test', '12345678'),
  );
  assert.notEqual(
    challengeHash('SYNTHETIC_VERIFY', key, 'a@example.test', '12345678'),
    challengeHash('SYNTHETIC_PASSWORD_RESET', key, 'a@example.test', '12345678'),
  );
});
