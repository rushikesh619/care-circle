import test from 'node:test';
import assert from 'node:assert/strict';
import {
  identifier,
  passwordHash,
  passwordMatches,
  base32,
  totp,
  matchTotp,
  seal,
  unseal,
} from '../server/identity.mjs';
import { loadKeyring } from '../server/keys.mts';
test('staging identifier restricted and normalized', () => {
  assert.equal(identifier(' Test@EXAMPLE.TEST '), 'test@example.test');
  assert.throws(() => identifier('test@gmail.com'));
});
test('salted password hashes and verification', async () => {
  const p = 'example-password-123';
  const a = await passwordHash(p),
    b = await passwordHash(p);
  assert.notEqual(a, b);
  assert.equal(await passwordMatches(p, a), true);
  assert.equal(await passwordMatches('wrong-password', a), false);
  assert.equal(await passwordMatches(p, null), false);
});
test('TOTP RFC test vector, replay prevention and encrypted secret', () => {
  const b = Buffer.from('12345678901234567890');
  assert.equal(base32(b), 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(totp(b, 1), '287082');
  assert.equal(matchTotp(b, '287082', 59000), 1);
  assert.equal(matchTotp(b, '287082', 59000, 1), null);
  const ring = loadKeyring({ JWT_SECRET: 'fictional-identity-test-secret-a-of-32-bytes-plus' });
  const other = loadKeyring({ JWT_SECRET: 'fictional-identity-test-secret-b-of-32-bytes-plus' });
  const encrypted = seal(b, ring);
  assert.deepEqual(unseal(encrypted, ring), b);
  assert.throws(() => unseal(encrypted, other));
});

test('authenticator apps show the Ovi issuer for new enrolments', async () => {
  const { otpauthUri, TOTP_ISSUER } = await import('../server/identity.mts');
  assert.equal(TOTP_ISSUER, 'Ovi');
  assert.equal(
    otpauthUri('qa+one@example.test', 'ABCDEF234567'),
    'otpauth://totp/Ovi:qa%2Bone%40example.test?secret=ABCDEF234567&issuer=Ovi',
  );
});
