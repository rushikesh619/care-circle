import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createHmac, randomBytes } from 'node:crypto';
import {
  protectInvite,
  recoverInvite,
  bindIdentifier,
  boundIdentifierMatches,
} from '../server/invite-crypto.mjs';
import { secret, hash, keyedHash } from '../server/identity.mjs';
import { loadKeyring, ciphertextKeyId } from '../server/keys.mts';

const SECRET_A = 'fictional-invite-test-secret-a-with-32-bytes-or-more';
const SECRET_B = 'fictional-invite-test-secret-b-with-32-bytes-or-more';
const ringA = () => loadKeyring({ JWT_SECRET: SECRET_A });
const ringB = () => loadKeyring({ JWT_SECRET: SECRET_B, JWT_SECRET_PREVIOUS: SECRET_A });
const ringC = () => loadKeyring({ JWT_SECRET: SECRET_B });
const token = secret(),
  row = { _id: 'i', groupId: 'g', invitedBy: 'u', tokenHash: hash(token) };

test('invite encryption retains exact code and is bound to creator and group', () => {
  const i = { ...row, tokenEncrypted: protectInvite(token, row, ringA()) };
  assert.equal(ciphertextKeyId(i.tokenEncrypted), ringA().current.id);
  assert.equal(recoverInvite(i, ringA()), token);
  assert.notEqual(i.tokenEncrypted, token);
  assert.equal(recoverInvite({ ...i, groupId: 'other' }, ringA()), null);
  assert.equal(recoverInvite({ ...i, invitedBy: 'other' }, ringA()), null);
  assert.equal(recoverInvite(i, ringC()), null, 'unknown key id');
  assert.equal(recoverInvite(row, ringA()), null);
  assert.equal(recoverInvite({ ...i, tokenHash: hash(secret()) }, ringA()), null);
});

test('invite codes survive a secret rotation and legacy ciphertexts stay recoverable', () => {
  const i = { ...row, tokenEncrypted: protectInvite(token, row, ringA()) };
  assert.equal(recoverInvite(i, ringB()), token, 'previous secret in the ring');
  const moved = { ...row, tokenEncrypted: protectInvite(token, row, ringB()) };
  assert.equal(ciphertextKeyId(moved.tokenEncrypted), ringB().current.id);
  assert.equal(recoverInvite(moved, ringC()), token, 'current secret alone after reseal');
  // Written before key ids existed: iv.tag.data under HMAC(secret, invite context).
  const legacyKey = createHmac('sha256', SECRET_A)
    .update('carecircle-invite-encryption-v1')
    .digest();
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', legacyKey, iv);
  cipher.setAAD(Buffer.from('i:g:u'));
  const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  const legacy = [iv, cipher.getAuthTag(), data].map((x) => x.toString('base64url')).join('.');
  assert.equal(ciphertextKeyId(legacy), null);
  assert.equal(recoverInvite({ ...row, tokenEncrypted: legacy }, ringA()), token);
  assert.equal(recoverInvite({ ...row, tokenEncrypted: legacy }, ringB()), token);
  assert.equal(recoverInvite({ ...row, tokenEncrypted: legacy }, ringC()), null);
});

test('bound invites match only the intended address, across rotation and for legacy hashes', () => {
  const email = 'intended@example.test';
  const bound = bindIdentifier(email, ringA());
  assert.equal(bound.bindingKeyId, ringA().current.id);
  assert.equal(boundIdentifierMatches(bound, email, ringA()), true);
  assert.equal(boundIdentifierMatches(bound, 'other@example.test', ringA()), false);
  assert.equal(boundIdentifierMatches(bound, email, ringB()), true, 'previous key by id');
  assert.equal(boundIdentifierMatches(bound, email, ringC()), false, 'key id retired');
  const legacy = { intendedIdentifierHash: keyedHash(SECRET_A, email) };
  assert.equal(boundIdentifierMatches(legacy, email, ringA()), true);
  assert.equal(boundIdentifierMatches(legacy, email, ringB()), true);
  assert.equal(boundIdentifierMatches(legacy, email, ringC()), false);
  assert.equal(boundIdentifierMatches({}, email, ringA()), false);
});
