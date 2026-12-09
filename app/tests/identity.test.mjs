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
  const encrypted = seal(b, 'test-key');
  assert.deepEqual(unseal(encrypted, 'test-key'), b);
  assert.throws(() => unseal(encrypted, 'other-key'));
});
