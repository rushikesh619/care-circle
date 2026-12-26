import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CODE_DIGITS,
  CODE_PATTERN,
  PENDING_KEY,
  PENDING_MAX_AGE_MS,
  cleanCode,
  identityError,
  loadPending,
  parsePending,
  savePending,
} from '../src/identity-code-rules.mts';
import { CHALLENGE_CODE_DIGITS, isChallengeCode } from '../server/challenge-policy.mts';
import { verificationCode } from '../server/identity.mts';
import { TEST_CODE } from '../server/app-env.mts';

const formAccepts = (code) => new RegExp('^(?:' + CODE_PATTERN + ')$').test(code);

test('the form, the server and the test code agree on six digits', () => {
  assert.equal(CHALLENGE_CODE_DIGITS, 6);
  assert.equal(CODE_DIGITS, CHALLENGE_CODE_DIGITS);
  for (const code of [TEST_CODE, '000000', ...Array.from({ length: 200 }, verificationCode)]) {
    assert.equal(formAccepts(code), true, code);
    assert.equal(isChallengeCode(code), true, code);
  }
  for (const code of ['', '12345', '1234567', '12345678', '12345a', ' 12345', '123456\n']) {
    assert.equal(formAccepts(code), false, code);
    assert.equal(isChallengeCode(code), false, code);
  }
});

test('typed and pasted codes keep only their digits', () => {
  for (const value of ['123456', ' 123456 ', '123 456', '123-456'])
    assert.equal(cleanCode(value), '123456');
  assert.equal(cleanCode('abc'), '');
  assert.equal(cleanCode('012345'), '012345');
});

test('refused codes and sign-ins are explained without error codes', () => {
  const refused = new Error('INVALID_CREDENTIALS');
  assert.match(identityError('verify', refused), /code or password is not correct/);
  assert.match(identityError('reset-confirm', refused), /code is not correct or has expired/);
  assert.match(identityError('login', refused), /email address or password is not correct/);
  assert.match(identityError('verify', new Error('RATE_LIMITED')), /Too many attempts/);
  assert.equal(identityError('verify', new Error('VERSION_CONFLICT')), 'VERSION CONFLICT');
  assert.equal(identityError('verify', 'x'), 'Request failed.');
});

test('a reload restores only a recent, well-formed step', () => {
  const now = 10_000_000,
    step = { mode: 'verify', identifier: 'a@example.test', sentAt: now - 1000 };
  assert.deepEqual(parsePending(JSON.stringify({ ...step, password: 'x' }), now), step);
  for (const bad of [
    null,
    '',
    'not json',
    'null',
    JSON.stringify({ ...step, mode: 'login' }),
    JSON.stringify({ ...step, identifier: '' }),
    JSON.stringify({ ...step, sentAt: 'x' }),
    JSON.stringify({ ...step, sentAt: now + 1 }),
    JSON.stringify({ ...step, sentAt: now - PENDING_MAX_AGE_MS }),
  ])
    assert.equal(parsePending(bad, now), null);
});

test('the step is saved and forgotten, and blocked storage is harmless', () => {
  const values = new Map(),
    store = {
      getItem: (k) => values.get(k) ?? null,
      setItem: (k, v) => values.set(k, v),
      removeItem: (k) => values.delete(k),
    },
    step = { mode: 'reset-confirm', identifier: 'a@example.test', sentAt: 5 };
  savePending(step, store);
  assert.deepEqual(loadPending(6, store), step);
  savePending(null, store);
  assert.equal(values.has(PENDING_KEY), false);
  const blocked = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
    removeItem: () => {},
  };
  assert.doesNotThrow(() => savePending(step, blocked));
  assert.equal(loadPending(6, blocked), null);
  assert.equal(loadPending(6, null), null);
});
