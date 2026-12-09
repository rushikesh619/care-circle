import {
  createHmac,
  createCipheriv,
  createDecipheriv,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { hash } from './identity.mjs';
const derive = (master) =>
  createHmac('sha256', master).update('carecircle-invite-encryption-v1').digest();
const aad = (i) => Buffer.from([String(i._id), String(i.groupId), String(i.invitedBy)].join(':'));
export function protectInvite(token, i, master) {
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', derive(master), iv);
  cipher.setAAD(aad(i));
  const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((x) => x.toString('base64url')).join('.');
}
export function recoverInvite(i, master) {
  if (!i.tokenEncrypted) return null;
  try {
    const [iv, tag, data] = i.tokenEncrypted.split('.').map((x) => Buffer.from(x, 'base64url'));
    const dec = createDecipheriv('aes-256-gcm', derive(master), iv);
    dec.setAAD(aad(i));
    dec.setAuthTag(tag);
    const token = Buffer.concat([dec.update(data), dec.final()]).toString('utf8');
    if (
      !/^[A-Za-z0-9_-]{43}$/.test(token) ||
      !timingSafeEqual(Buffer.from(hash(token)), Buffer.from(i.tokenHash))
    )
      return null;
    return token;
  } catch {
    return null;
  }
}
