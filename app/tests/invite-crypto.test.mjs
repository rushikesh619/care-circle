import test from 'node:test';
import assert from 'node:assert/strict';
import { protectInvite, recoverInvite } from '../server/invite-crypto.mjs';
import { secret, hash } from '../server/identity.mjs';
const token = secret(),
  row = { _id: 'i', groupId: 'g', invitedBy: 'u', tokenHash: hash(token) },
  key = 'synthetic test key for encryption';
test('invite encryption retains exact code and is bound to creator and group', () => {
  const i = { ...row, tokenEncrypted: protectInvite(token, row, key) };
  assert.equal(recoverInvite(i, key), token);
  assert.notEqual(i.tokenEncrypted, token);
  assert.equal(recoverInvite({ ...i, groupId: 'other' }, key), null);
  assert.equal(recoverInvite({ ...i, invitedBy: 'other' }, key), null);
  assert.equal(recoverInvite(i, 'wrong key'), null);
  assert.equal(recoverInvite(row, key), null);
  assert.equal(recoverInvite({ ...i, tokenHash: hash(secret()) }, key), null);
});
