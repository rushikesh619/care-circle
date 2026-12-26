import { CHALLENGE_CODE_DIGITS } from './challenge-policy.mts';
import {
  type BinaryLike,
  randomBytes,
  randomInt,
  createHash,
  createHmac,
  timingSafeEqual,
  scrypt,
  createCipheriv,
  createDecipheriv,
} from 'node:crypto';
import { ensure } from './rules.mts';
import {
  type IdentifierPolicy,
  environmentPolicy,
  policyAllows,
  isMailbox,
} from './pilot-identifiers.mts';
import { realFlow } from './app-env.mts';
import type { Keyring } from './keys.mts';
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const derive = (
  password: string,
  salt: Buffer,
  length: number,
  options: { N: number; r: number; p: number; maxmem: number },
) =>
  new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, length, options, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
export const secret = () => randomBytes(32).toString('base64url');
export const hash = (x: BinaryLike) => createHash('sha256').update(x).digest('hex');
export const keyedHash = (key: BinaryLike, x: BinaryLike) =>
  createHmac('sha256', key).update(x).digest('hex');
/**
 * Normalizes an account email. The synthetic flow accepts fictional addresses and explicitly
 * invited pilot ones; the real flow accepts any well-formed address (ownership is proved by the
 * emailed verification code).
 */
export function identifier(
  raw: string,
  policy: IdentifierPolicy = environmentPolicy(),
  real: boolean = realFlow(),
) {
  const x = raw.trim().toLowerCase();
  if (real) ensure(isMailbox(x), 422, 'VALIDATION_FAILED');
  else ensure(policyAllows(policy, x), 422, 'SYNTHETIC_IDENTIFIER_REQUIRED');
  return x;
}
export async function passwordHash(p: string) {
  ensure(
    typeof p === 'string' && p.length >= 12 && p.length <= 128 && Buffer.byteLength(p) <= 512,
    422,
    'VALIDATION_FAILED',
  );
  const salt = randomBytes(16),
    key = await derive(p, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
  return 'scrypt$' + salt.toString('hex') + '$' + key.toString('hex');
}
export async function passwordMatches(p: string, encoded: unknown) {
  const valid =
    typeof encoded === 'string' && /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(encoded);
  const parts = valid ? encoded.split('$') : ['scrypt', '0'.repeat(32), '0'.repeat(128)];
  const key = await derive(p, Buffer.from(parts[1], 'hex'), 64, {
    N: 32768,
    r: 8,
    p: 3,
    maxmem: 64 * 1024 * 1024,
  });
  return timingSafeEqual(key, Buffer.from(parts[2], 'hex')) && valid;
}
export const resetCodeHash = (key: BinaryLike, email: string, code: string) =>
  keyedHash(key, 'synthetic-password-reset:' + email + ':' + code);
/** A uniformly random code; leading zeros are kept. */
export const verificationCode = () =>
  String(randomInt(0, 10 ** CHALLENGE_CODE_DIGITS)).padStart(CHALLENGE_CODE_DIGITS, '0');
export type ChallengePurpose = 'SYNTHETIC_VERIFY' | 'SYNTHETIC_PASSWORD_RESET';
/** Purpose-bound keyed hash under the ring's challenge key (codes live ten minutes). */
export const challengeHash = (
  purpose: ChallengePurpose,
  key: BinaryLike,
  email: string,
  code: string,
) =>
  purpose === 'SYNTHETIC_PASSWORD_RESET'
    ? resetCodeHash(key, email, code)
    : keyedHash(key, email + ':' + code);
export function base32(bytes: Uint8Array) {
  let bits = 0,
    value = 0,
    out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}
/** Product name shown by authenticator apps for new enrolments (existing secrets keep working). */
export const TOTP_ISSUER = 'Ovi';
/** Enrolment URI for authenticator apps: label "Ovi:<email>" and issuer "Ovi". */
export function otpauthUri(email: string, encodedSecret: string) {
  return (
    'otpauth://totp/' +
    TOTP_ISSUER +
    ':' +
    encodeURIComponent(email) +
    '?secret=' +
    encodedSecret +
    '&issuer=' +
    TOTP_ISSUER
  );
}
export function totp(secretBytes: Uint8Array, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secretBytes).update(counter).digest(),
    offset = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, '0');
}
export function matchTotp(bytes: Uint8Array, code: unknown, now = Date.now(), last = -1) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return null;
  const step = Math.floor(now / 30000);
  for (const n of [step, step - 1, step + 1])
    if (n > last && timingSafeEqual(Buffer.from(totp(bytes, n)), Buffer.from(code))) return n;
  return null;
}
// Authenticator secrets at rest: `keyId.iv.tag.data` under the ring's current mfa key. Values
// written before key ids existed are `iv.tag.data` under an HMAC derivation of the raw secret
// and are still readable; the reseal script moves them to the current key.
const legacyMfaKey = (raw: BinaryLike) =>
  createHmac('sha256', raw).update('carecircle-synthetic-mfa-v1').digest();
export function seal(bytes: Uint8Array, ring: Keyring) {
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', ring.current.key('mfa'), iv);
  const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return [
    ring.current.id,
    ...[iv, cipher.getAuthTag(), encrypted].map((x) => x.toString('base64url')),
  ].join('.');
}
export function unseal(value: string, ring: Keyring) {
  const parts = value.split('.');
  const keys =
    parts.length === 4
      ? [ring.byId(parts[0])?.key('mfa')].filter((k) => k !== undefined)
      : parts.length === 3
        ? ring.rawSecrets.map(legacyMfaKey)
        : [];
  const [iv, tag, data] = parts.slice(-3).map((x) => Buffer.from(x, 'base64url'));
  let failure: unknown = new Error('No key for this ciphertext.');
  for (const key of keys) {
    try {
      const dec = createDecipheriv('aes-256-gcm', key, iv);
      dec.setAuthTag(tag);
      return Buffer.concat([dec.update(data), dec.final()]);
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}
