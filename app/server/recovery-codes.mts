// MFA recovery codes: ten single-use codes per account, shown once, stored only as SHA-256
// hashes. Each code carries 60 random bits, so an unkeyed hash is enough (as for refresh tokens)
// and stays valid across JWT_SECRET rotations.
import { randomBytes } from 'node:crypto';
import { base32, hash } from './identity.mts';

export const RECOVERY_CODE_COUNT = 10;
const SHAPE = /^[A-Z2-7]{12}$/;

/** One code: 12 base32 characters shown as XXXX-XXXX-XXXX. */
export function recoveryCode(bytes = randomBytes(8)): string {
  const raw = base32(bytes).slice(0, 12);
  return raw.slice(0, 4) + '-' + raw.slice(4, 8) + '-' + raw.slice(8, 12);
}
export function recoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  const codes = new Set<string>();
  while (codes.size < count) codes.add(recoveryCode());
  return [...codes];
}
/** What the user typed, without case, spaces or dashes; null when it cannot be a code. */
export function normalizeRecoveryCode(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 32) return null;
  const x = value.toUpperCase().replace(/[\s-]/g, '');
  return SHAPE.test(x) ? x : null;
}
/** Stored form of a code; null when the input cannot be a code. */
export function recoveryHash(value: unknown): string | null {
  const x = normalizeRecoveryCode(value);
  return x === null ? null : hash('carecircle-recovery-v1:' + x);
}
