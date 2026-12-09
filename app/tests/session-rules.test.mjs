import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sessionIdentity,
  selectGroup,
  isRevokedGroup,
  isSessionError,
} from '../src/session-rules.mjs';
const t = (sub, sid) =>
  'x.' + Buffer.from(JSON.stringify({ sub, sid })).toString('base64url') + '.x';
test('session retry cannot cross account or session', () => {
  assert.equal(sessionIdentity(t('a', 's')), 'a:s');
  assert.notEqual(sessionIdentity(t('a', 's')), sessionIdentity(t('a', 'new')));
  assert.equal(sessionIdentity('bad'), null);
});
test('revoked selection falls back without losing remaining groups', () => {
  const gs = [{ id: 'b' }, { id: 'c' }];
  assert.equal(selectGroup(gs, 'a'), 'b');
  assert.equal(selectGroup(gs, 'c'), 'c');
  assert.equal(selectGroup([], 'a'), '');
});
test('MFA step-up is not session expiry or membership revocation', () => {
  assert.equal(isSessionError({ status: 403, code: 'MFA_REQUIRED' }), false);
  assert.equal(isRevokedGroup({ status: 403, code: 'MFA_REQUIRED' }), false);
  assert.equal(isSessionError({ status: 401, code: 'SESSION_REVOKED' }), true);
  assert.equal(isRevokedGroup({ status: 403, code: 'NOT_GROUP_MEMBER' }), true);
});
