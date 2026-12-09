import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

// Compile this dependency-free TS boundary in memory for the existing Node test runner.
const source = readFileSync(new URL('../src/auth-types.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2024, module: ts.ModuleKind.ESNext },
});
const { parseAuthSession, parseMfaEnrollment, parseCreatedGroup } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64')
);

const id = '0123456789abcdef01234567';
const session = {
  accessToken: 'fictional-token',
  expiresIn: 900,
  user: { id, name: 'Test member', timezone: 'Asia/Kolkata', mfaEnabled: false },
};

test('authentication response preserves optional MFA state', () => {
  assert.deepEqual(parseAuthSession(session), session);
  const { mfaEnabled: _mfa, ...user } = session.user;
  assert.deepEqual(parseAuthSession({ ...session, user }).user, user);
});

test('reject malformed authentication and non-boolean MFA state', () => {
  for (const value of [
    null,
    [],
    {},
    { ...session, accessToken: '' },
    { ...session, expiresIn: 1 },
    { ...session, user: { ...session.user, id: 'invalid' } },
    { ...session, user: { ...session.user, mfaEnabled: 'false' } },
  ]) {
    assert.throws(() => parseAuthSession(value), { message: 'INVALID_AUTH_RESPONSE' });
  }
});

test('enrollment and group creation require valid response fields', () => {
  const enrollment = {
    enrollmentId: id,
    secret: 'ABCDEFGHIJKLMNOP',
    otpauthUri: 'otpauth://totp/test',
  };
  assert.deepEqual(parseMfaEnrollment(enrollment), enrollment);
  assert.throws(() => parseMfaEnrollment({ ...enrollment, secret: 'short' }), {
    message: 'INVALID_MFA_RESPONSE',
  });
  assert.deepEqual(parseCreatedGroup({ id, name: 'Synthetic circle' }), { id });
  assert.throws(() => parseCreatedGroup({ id: 123 }), { message: 'INVALID_GROUP_RESPONSE' });
});
