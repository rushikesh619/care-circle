// Key ring. Every secret-derived key the server uses comes from here: one key per purpose,
// derived with HKDF from JWT_SECRET, and from JWT_SECRET_PREVIOUS as well while a rotation
// completes. Each key set has a short id that is stored next to ciphertexts and bound-invite
// hashes and carried as the access token's kid, so values can be read without guessing which
// secret produced them. Values written before key ids existed (three-part ciphertexts, bound
// invites without bindingKeyId) are read through the legacy derivations in identity.mts and
// invite-crypto.mts, which use the raw secrets exposed here for that purpose only; the reseal
// script moves them to the current key.
import { createHash, createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { SignJWT } from 'jose';

export const purposes = [
  'signing', // access token HMAC
  'mfa', // sealed authenticator secrets
  'invite', // encrypted invite codes
  'invite-binding', // intended-recipient hash on single-use invites
  'cursor', // signed pagination cursors
  'attempts', // keyed rate-limit counters
  'challenge', // verification and reset code hashes
  'throttle', // Redis rate limiter key hashing
] as const;
export type Purpose = (typeof purposes)[number];
export type KeySet = { readonly id: string; key(purpose: Purpose): Buffer };
export type Keyring = {
  readonly current: KeySet;
  readonly previous: KeySet | null;
  /** Verification candidates, current first. */
  readonly all: readonly KeySet[];
  byId(id: unknown): KeySet | null;
  /** Raw secrets, current first, for records written before key ids existed. */
  readonly rawSecrets: readonly Buffer[];
};

const MIN_SECRET_BYTES = 32;
const KEY_ID_HEX = 12;
export const ACCESS_TOKEN_TTL = '15m';

export const keyIdFor = (secret: Buffer) =>
  createHash('sha256')
    .update('carecircle-key-id:')
    .update(secret)
    .digest('hex')
    .slice(0, KEY_ID_HEX);

function keySet(secret: Buffer): KeySet {
  const derived = new Map<Purpose, Buffer>();
  return {
    id: keyIdFor(secret),
    key(purpose) {
      let key = derived.get(purpose);
      if (!key) {
        key = Buffer.from(
          hkdfSync('sha256', secret, 'carecircle-keyring-v1', 'carecircle:' + purpose, 32),
        );
        derived.set(purpose, key);
      }
      return key;
    },
  };
}

const strong = (value: unknown): value is string =>
  typeof value === 'string' && Buffer.byteLength(value) >= MIN_SECRET_BYTES;

let cached: { token: string; ring: Keyring } | null = null;

/** Builds (and memoizes per secret values) the ring from the environment. Throws on bad input. */
export function loadKeyring(env: NodeJS.ProcessEnv = process.env): Keyring {
  const current = env.JWT_SECRET,
    previous = env.JWT_SECRET_PREVIOUS;
  const token = (current ?? '') + '\u0000' + (previous ?? '');
  if (cached && cached.token === token) return cached.ring;
  if (!strong(current)) throw new Error('Generate a unique JWT_SECRET of at least 32 bytes.');
  if (previous !== undefined && previous !== '' && (!strong(previous) || previous === current))
    throw new Error(
      'JWT_SECRET_PREVIOUS must be a different secret of at least 32 bytes, set only while a rotation completes.',
    );
  const currentSet = keySet(Buffer.from(current));
  const previousSet = previous ? keySet(Buffer.from(previous)) : null;
  const all = previousSet ? [currentSet, previousSet] : [currentSet];
  const ring: Keyring = {
    current: currentSet,
    previous: previousSet,
    all,
    byId: (id) => (typeof id === 'string' ? (all.find((set) => set.id === id) ?? null) : null),
    rawSecrets: previous ? [Buffer.from(current), Buffer.from(previous)] : [Buffer.from(current)],
  };
  cached = { token, ring };
  return ring;
}

/** Key id prefix of a four-part ciphertext (`id.iv.tag.data`); null for a legacy three-part one. */
export function ciphertextKeyId(value: string): string | null {
  const parts = value.split('.');
  return parts.length === 4 ? parts[0] : null;
}
export const needsReseal = (value: string, ring: Keyring) =>
  ciphertextKeyId(value) !== ring.current.id;

/** base64url HMAC of data with the current key for the purpose. */
export const macSign = (ring: Keyring, purpose: Purpose, data: string) =>
  createHmac('sha256', ring.current.key(purpose)).update(data).digest('base64url');

/** Constant-time check against every key set in the ring (current, then previous). */
export function macValid(ring: Keyring, purpose: Purpose, data: string, signature: unknown) {
  if (typeof signature !== 'string' || signature === '') return false;
  const given = Buffer.from(signature);
  return ring.all.some((set) => {
    const expected = Buffer.from(
      createHmac('sha256', set.key(purpose)).update(data).digest('base64url'),
    );
    return expected.length === given.length && timingSafeEqual(expected, given);
  });
}

/** Signs a 15-minute access token with the current signing key; kid names the key set. */
export function signAccessToken(
  ring: Keyring,
  claims: { sub: string; sid: string; epoch: number },
): Promise<string> {
  return new SignJWT({ sid: claims.sid, epoch: claims.epoch })
    .setProtectedHeader({ alg: 'HS256', kid: ring.current.id })
    .setSubject(claims.sub)
    .setIssuer('carecircle-local')
    .setAudience('carecircle-api')
    .setIssuedAt()
    .setExpirationTime(ACCESS_TOKEN_TTL)
    .sign(ring.current.key('signing'));
}

/** jose key resolver: the token's kid must name a key set in the ring. */
export const accessTokenKey =
  (ring: Keyring) =>
  (header: { kid?: string }): Uint8Array => {
    const set = ring.byId(header.kid);
    if (!set) throw new Error('Unknown access token key id.');
    return set.key('signing');
  };
