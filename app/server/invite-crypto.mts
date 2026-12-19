// Invite codes at rest and the intended-recipient binding of single-use invites. Codes are
// encrypted as `keyId.iv.tag.data` under the ring's current invite key with the invite, group
// and creator ids as associated data; a code written before key ids existed (`iv.tag.data`
// under an HMAC derivation of the raw secret) is still recoverable and is moved by the reseal
// script. The binding hash carries its key id too; a legacy hash (no bindingKeyId) is checked
// against the raw secrets until the invite expires (72 hours), because the e-mail it hashes
// is not known to the server.
import { idText, type EntityId } from './domain-types.mts';
import {
  type BinaryLike,
  createHmac,
  createCipheriv,
  createDecipheriv,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { hash, keyedHash } from './identity.mts';
import type { Keyring } from './keys.mts';

const legacyInviteKey = (raw: BinaryLike) =>
  createHmac('sha256', raw).update('carecircle-invite-encryption-v1').digest();
type InviteBinding = { _id: EntityId; groupId: EntityId; invitedBy: EntityId };
type StoredInvite = InviteBinding & { tokenEncrypted?: string | null; tokenHash: string };
const aad = (i: InviteBinding) =>
  Buffer.from([idText(i._id), idText(i.groupId), idText(i.invitedBy)].join(':'));

export function protectInvite(token: string, i: InviteBinding, ring: Keyring) {
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', ring.current.key('invite'), iv);
  cipher.setAAD(aad(i));
  const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [
    ring.current.id,
    ...[iv, cipher.getAuthTag(), data].map((x) => x.toString('base64url')),
  ].join('.');
}

export function recoverInvite(i: StoredInvite, ring: Keyring) {
  if (!i.tokenEncrypted) return null;
  const parts = i.tokenEncrypted.split('.');
  const keys =
    parts.length === 4
      ? [ring.byId(parts[0])?.key('invite')].filter((k) => k !== undefined)
      : parts.length === 3
        ? ring.rawSecrets.map(legacyInviteKey)
        : [];
  const [iv, tag, data] = parts.slice(-3).map((x) => Buffer.from(x, 'base64url'));
  for (const key of keys) {
    try {
      const dec = createDecipheriv('aes-256-gcm', key, iv);
      dec.setAAD(aad(i));
      dec.setAuthTag(tag);
      const token = Buffer.concat([dec.update(data), dec.final()]).toString('utf8');
      if (
        /^[A-Za-z0-9_-]{43}$/.test(token) &&
        timingSafeEqual(Buffer.from(hash(token)), Buffer.from(i.tokenHash))
      )
        return token;
      return null;
    } catch {
      // try the next candidate key
    }
  }
  return null;
}

type Bound = { intendedIdentifierHash?: unknown; bindingKeyId?: unknown };

/** Fields that bind a single-use invite to a normalized e-mail address. */
export function bindIdentifier(email: string, ring: Keyring) {
  return {
    intendedIdentifierHash: keyedHash(ring.current.key('invite-binding'), email),
    bindingKeyId: ring.current.id,
  };
}

/** True when the invite was issued for this normalized e-mail address. */
export function boundIdentifierMatches(i: Bound, email: string, ring: Keyring) {
  if (typeof i.intendedIdentifierHash !== 'string') return false;
  const stored = Buffer.from(i.intendedIdentifierHash);
  const candidates =
    typeof i.bindingKeyId === 'string'
      ? [ring.byId(i.bindingKeyId)?.key('invite-binding')].filter((k) => k !== undefined)
      : ring.rawSecrets;
  return candidates.some((key) => {
    const expected = Buffer.from(keyedHash(key, email));
    return expected.length === stored.length && timingSafeEqual(expected, stored);
  });
}
