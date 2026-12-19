import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createHmac, randomBytes } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import {
  loadKeyring,
  purposes,
  ciphertextKeyId,
  needsReseal,
  macSign,
  macValid,
  signAccessToken,
  accessTokenKey,
} from '../server/keys.mts';
import { seal, unseal } from '../server/identity.mts';

const SECRET_A = 'fictional-keyring-test-secret-a-with-at-least-32-bytes';
const SECRET_B = 'fictional-keyring-test-secret-b-with-at-least-32-bytes';
const ringA = () => loadKeyring({ JWT_SECRET: SECRET_A });
const rotating = () => loadKeyring({ JWT_SECRET: SECRET_B, JWT_SECRET_PREVIOUS: SECRET_A });
const ringB = () => loadKeyring({ JWT_SECRET: SECRET_B });
const verifyOptions = {
  algorithms: ['HS256'],
  issuer: 'carecircle-local',
  audience: 'carecircle-api',
  requiredClaims: ['sub', 'sid', 'exp', 'iat', 'epoch'],
  maxTokenAge: '15m',
};

test('the ring rejects missing, short or repeated secrets', () => {
  assert.throws(() => loadKeyring({}), /JWT_SECRET of at least 32 bytes/);
  assert.throws(() => loadKeyring({ JWT_SECRET: 'short' }), /JWT_SECRET of at least 32 bytes/);
  assert.throws(
    () => loadKeyring({ JWT_SECRET: SECRET_A, JWT_SECRET_PREVIOUS: SECRET_A }),
    /JWT_SECRET_PREVIOUS must be a different secret/,
  );
  assert.throws(
    () => loadKeyring({ JWT_SECRET: SECRET_A, JWT_SECRET_PREVIOUS: 'short' }),
    /JWT_SECRET_PREVIOUS must be a different secret/,
  );
  assert.equal(loadKeyring({ JWT_SECRET: SECRET_A, JWT_SECRET_PREVIOUS: '' }).previous, null);
});

test('keys are per purpose, deterministic, 32 bytes, and identified by a short id', () => {
  const ring = ringA();
  assert.match(ring.current.id, /^[a-f0-9]{12}$/);
  assert.notEqual(ring.current.id, ringB().current.id);
  const seen = new Set();
  for (const purpose of purposes) {
    const key = ring.current.key(purpose);
    assert.equal(key.length, 32);
    assert.equal(key.equals(ringA().current.key(purpose)), true, 'deterministic');
    seen.add(key.toString('hex'));
  }
  assert.equal(seen.size, purposes.length, 'every purpose gets its own key');
  for (const purpose of purposes)
    assert.equal(ring.current.key(purpose).equals(ringB().current.key(purpose)), false);
  assert.equal(ring.byId(ring.current.id), ring.current);
  assert.equal(ring.byId('unknown'), null);
  assert.equal(ring.byId(undefined), null);
  assert.equal(rotating().previous?.id, ringA().current.id);
  assert.deepEqual(
    rotating().all.map((set) => set.id),
    [ringB().current.id, ringA().current.id],
  );
});

test('sealed values carry their key id, survive rotation and are moved by reseal', () => {
  const bytes = randomBytes(20);
  const sealed = seal(bytes, ringA());
  assert.equal(ciphertextKeyId(sealed), ringA().current.id);
  assert.equal(needsReseal(sealed, ringA()), false);
  assert.deepEqual(unseal(sealed, rotating()), bytes, 'readable while the previous secret is kept');
  assert.equal(needsReseal(sealed, rotating()), true);
  const moved = seal(unseal(sealed, rotating()), rotating());
  assert.equal(ciphertextKeyId(moved), ringB().current.id);
  assert.deepEqual(unseal(moved, ringB()), bytes, 'readable once the previous secret is retired');
  assert.throws(() => unseal(sealed, ringB()), 'retired key id is refused');
  assert.throws(() => unseal('a.b', ringA()));
});

test('legacy three-part ciphertexts stay readable through the raw secret', () => {
  const bytes = randomBytes(20);
  const legacyKey = createHmac('sha256', SECRET_A).update('carecircle-synthetic-mfa-v1').digest();
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', legacyKey, iv);
  const data = Buffer.concat([cipher.update(bytes), cipher.final()]);
  const legacy = [iv, cipher.getAuthTag(), data].map((x) => x.toString('base64url')).join('.');
  assert.equal(ciphertextKeyId(legacy), null);
  assert.equal(needsReseal(legacy, ringA()), true);
  assert.deepEqual(unseal(legacy, ringA()), bytes);
  assert.deepEqual(unseal(legacy, rotating()), bytes);
  assert.throws(() => unseal(legacy, ringB()));
});

test('access tokens name their key and verify across a rotation but never without a kid', async () => {
  const claims = { sub: 'a'.repeat(24), sid: 'b'.repeat(24), epoch: 3 };
  const token = await signAccessToken(ringA(), claims);
  const header = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString());
  assert.deepEqual(header, { alg: 'HS256', kid: ringA().current.id });
  const { payload } = await jwtVerify(token, accessTokenKey(ringA()), verifyOptions);
  assert.equal(payload.sub, claims.sub);
  assert.equal(payload.sid, claims.sid);
  assert.equal(payload.epoch, 3);
  await jwtVerify(token, accessTokenKey(rotating()), verifyOptions);
  await assert.rejects(
    jwtVerify(token, accessTokenKey(ringB()), verifyOptions),
    /Unknown access token key id/,
  );
  const rawSigned = await new SignJWT({ sid: claims.sid, epoch: 3 })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.sub)
    .setIssuer('carecircle-local')
    .setAudience('carecircle-api')
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(new TextEncoder().encode(SECRET_A));
  await assert.rejects(
    jwtVerify(rawSigned, accessTokenKey(ringA()), verifyOptions),
    /Unknown access token key id/,
  );
});

test('cursor signatures verify against the current and previous keys only', () => {
  const data = Buffer.from('{"binding":"x"}').toString('base64url');
  const sig = macSign(ringA(), 'cursor', data);
  assert.equal(macValid(ringA(), 'cursor', data, sig), true);
  assert.equal(macValid(rotating(), 'cursor', data, sig), true);
  assert.equal(macValid(ringB(), 'cursor', data, sig), false);
  assert.equal(macValid(ringA(), 'cursor', data + 'x', sig), false);
  assert.equal(macValid(ringA(), 'attempts', data, sig), false, 'purpose bound');
  assert.equal(macValid(ringA(), 'cursor', data, ''), false);
  assert.equal(macValid(ringA(), 'cursor', data, undefined), false);
  assert.notEqual(macSign(rotating(), 'cursor', data), sig, 'signs with the current key');
});
