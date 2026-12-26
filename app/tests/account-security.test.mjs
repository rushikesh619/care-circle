import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RECOVERY_CODE_COUNT,
  normalizeRecoveryCode,
  recoveryCode,
  recoveryCodes,
  recoveryHash,
} from '../server/recovery-codes.mts';
import {
  DELETE_CONFIRMATION,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_RULE,
  RECOVERY_CODE_HELP,
  nameToSave,
  openDeletion,
  passwordProblem,
  recoveryCodesText,
} from '../src/account-rules.mts';
import { passwordHash } from '../server/identity.mts';
import { input, output } from '../server/contracts.mts';

test('recovery codes are ten distinct XXXX-XXXX-XXXX base32 codes', () => {
  const codes = recoveryCodes();
  assert.equal(codes.length, RECOVERY_CODE_COUNT);
  assert.equal(new Set(codes).size, RECOVERY_CODE_COUNT);
  for (const c of codes) assert.match(c, /^[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}$/);
  // Deterministic for fixed bytes; 8 random bytes give 60 bits after truncation.
  assert.equal(recoveryCode(Buffer.alloc(8)), 'AAAA-AAAA-AAAA');
  assert.equal(
    output('MfaRecoveryCodes', { codes, createdAt: new Date().toISOString() }).codes,
    codes,
  );
  assert.throws(
    () =>
      output('MfaRecoveryCodes', { codes: codes.slice(1), createdAt: new Date().toISOString() }),
    /DEPENDENCY_UNAVAILABLE/,
  );
});

test('typed recovery codes are normalized before hashing; anything else is refused', () => {
  const [code] = recoveryCodes(1);
  const h = recoveryHash(code);
  assert.match(h, /^[a-f0-9]{64}$/);
  assert.equal(recoveryHash(code.toLowerCase()), h);
  assert.equal(recoveryHash(code.replaceAll('-', ' ')), h);
  assert.equal(recoveryHash(' ' + code.replaceAll('-', '') + ' '), h);
  assert.notEqual(recoveryHash(recoveryCodes(1)[0]), h);
  assert.notEqual(h, code, 'stored form is never the code');
  for (const bad of [
    '',
    'AAAA-AAAA-AAA',
    'AAAA-AAAA-AAAAA',
    'AAAA-AAAA-AAA1',
    '0000-0000-0000',
    12,
    null,
  ])
    assert.equal(normalizeRecoveryCode(bad), null, String(bad));
  assert.equal(normalizeRecoveryCode('x'.repeat(40)), null);
});

test('contract: login takes a recovery code; password and profile bodies are strict', () => {
  input('/auth/login', 'post', {
    identifier: 'qa@example.test',
    password: 'fictional-password',
    recoveryCode: 'AAAA-BBBB-CCCC',
  });
  assert.throws(
    () =>
      input('/auth/login', 'post', {
        identifier: 'qa@example.test',
        password: 'fictional-password',
        recoveryCode: 'short',
      }),
    /INVALID_REQUEST/,
  );
  // In-app confirmation (REST 2.14.0): exactly one of an authenticator code or a recovery code.
  input('/auth/mfa/step-up', 'post', { code: '123456' });
  input('/auth/mfa/step-up', 'post', { recoveryCode: 'aaaa bbbb cccc' });
  for (const bad of [
    {},
    { code: '123456', recoveryCode: 'AAAA-BBBB-CCCC' },
    { recoveryCode: 'short' },
    { code: 'AAAA-BBBB-CCCC' },
    { recoveryCode: 'AAAA-BBBB-CCCC', mfaCode: '123456' },
  ])
    assert.throws(
      () => input('/auth/mfa/step-up', 'post', bad),
      /INVALID_REQUEST/,
      JSON.stringify(bad),
    );
  input('/auth/password', 'post', { currentPassword: 'x', newPassword: 'a'.repeat(12) });
  assert.throws(
    () => input('/auth/password', 'post', { currentPassword: 'x', newPassword: 'short' }),
    /INVALID_REQUEST/,
  );
  assert.throws(
    () =>
      input('/auth/password', 'post', {
        currentPassword: 'x',
        newPassword: 'a'.repeat(12),
        mfaCode: '123456',
      }),
    /INVALID_REQUEST/,
  );
  input('/account/profile', 'patch', { name: 'New name' });
  assert.throws(() => input('/account/profile', 'patch', { name: '' }), /INVALID_REQUEST/);
  assert.throws(
    () => input('/account/profile', 'patch', { name: 'x', timezone: 'UTC' }),
    /INVALID_REQUEST/,
  );
  assert.deepEqual(output('MfaRecoveryStatus', { remaining: 0, createdAt: null }), {
    remaining: 0,
    createdAt: null,
  });
  assert.throws(
    () => output('MfaRecoveryStatus', { remaining: 11, createdAt: null }),
    /DEPENDENCY_UNAVAILABLE/,
  );
});

test('password form checks match the server rules', () => {
  const good = 'a-new-password-1';
  assert.equal(passwordProblem('', good, good), 'Enter your current password.');
  assert.match(passwordProblem('old', 'short', 'short'), /at least 12/);
  assert.match(passwordProblem('old', 'x'.repeat(129), 'x'.repeat(129)), /at most 128/);
  assert.match(passwordProblem(good, good, good), /different/);
  assert.match(passwordProblem('old', good, good + 'x'), /do not match/);
  assert.equal(passwordProblem('old', good, good), null);
});

test('display name, recovery file and open deletion request rules', () => {
  assert.equal(nameToSave('  New Name ', 'Old'), 'New Name');
  assert.equal(nameToSave('Old', 'Old'), null);
  assert.equal(nameToSave('   ', 'Old'), null);
  assert.equal(nameToSave('x'.repeat(201), 'Old'), null);
  const text = recoveryCodesText(['AAAA-BBBB-CCCC', 'DDDD-EEEE-FFFF'], '2030-01-01T00:00:00Z');
  assert.match(text, /^Ovi recovery codes\nCreated 2030-01-01T00:00:00.000Z\n/);
  assert.ok(text.includes('\nAAAA-BBBB-CCCC\nDDDD-EEEE-FFFF\n'));
  assert.equal(DELETE_CONFIRMATION, 'DELETE');
  const rows = [
    { id: '1', type: 'DELETE', status: 'REJECTED' },
    { id: '2', type: 'EXPORT', status: 'PENDING' },
    { id: '3', type: 'DELETE', status: 'IN_REVIEW' },
  ];
  assert.equal(openDeletion(rows).id, '3');
  assert.equal(openDeletion(rows.slice(0, 2)), undefined);
  assert.equal(openDeletion([{ id: '4', type: 'DELETE', status: 'PENDING' }]).id, '4');
});

test('the password rule shown on screen is the one the server applies', async () => {
  assert.equal(PASSWORD_RULE, '12 characters or more');
  await assert.rejects(passwordHash('x'.repeat(PASSWORD_MIN_LENGTH - 1)), {
    code: 'VALIDATION_FAILED',
  });
  await assert.rejects(passwordHash('x'.repeat(PASSWORD_MAX_LENGTH + 1)), {
    code: 'VALIDATION_FAILED',
  });
  for (const length of [PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH])
    assert.equal(typeof (await passwordHash('x'.repeat(length))), 'string');
  // The change-password form names the same limits.
  const current = 'a-current-password';
  assert.match(
    passwordProblem(current, 'x'.repeat(PASSWORD_MIN_LENGTH - 1), 'x'),
    new RegExp('at least ' + PASSWORD_MIN_LENGTH + ' characters'),
  );
  assert.match(
    passwordProblem(current, 'x'.repeat(PASSWORD_MAX_LENGTH + 1), 'x'),
    new RegExp('at most ' + PASSWORD_MAX_LENGTH + ' characters'),
  );
});

test('the recovery-code help names no pilot and says whom to ask', () => {
  assert.match(RECOVERY_CODE_HELP, /Contact the team for help\.$/);
  assert.match(RECOVERY_CODE_HELP, /No codes saved\? You need your authenticator app to sign in\./);
  assert.doesNotMatch(RECOVERY_CODE_HELP, /pilot|synthetic|fictional|\btest\b/i);
});
