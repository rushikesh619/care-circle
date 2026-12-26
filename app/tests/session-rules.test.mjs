import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sessionIdentity,
  selectGroup,
  isRevokedGroup,
  isSessionError,
  isSessionExpiry,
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
test('a session that ran out is a session error the device treats differently from the rest', () => {
  const expired = { status: 401, code: 'SESSION_EXPIRED' };
  assert.equal(isSessionError(expired), true);
  assert.equal(isSessionExpiry(expired), true);
  // Withdrawn, unknown to the server, or no usable token: none of these is an ordinary expiry.
  for (const code of ['SESSION_REVOKED', 'INVALID_TOKEN']) {
    assert.equal(isSessionError({ status: 401, code }), true);
    assert.equal(isSessionExpiry({ status: 401, code }), false);
  }
  // The same word on another status, or no error at all, is not one either.
  assert.equal(isSessionExpiry({ status: 403, code: 'SESSION_EXPIRED' }), false);
  assert.equal(isSessionError({ status: 403, code: 'SESSION_EXPIRED' }), false);
  assert.equal(isSessionExpiry(null), false);
  assert.equal(isSessionExpiry(new Error('SESSION_EXPIRED')), false);
});
