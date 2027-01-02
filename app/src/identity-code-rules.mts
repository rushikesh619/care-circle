// Rules for the signed-out code steps (email verification and password reset): the code format,
// plain-language errors, and which step to return to after a reload. The server repeats every
// check; nothing here grants anything.

/** Digits in an emailed code. Matches the server's CHALLENGE_CODE_DIGITS. */
export const CODE_DIGITS = 6;
/** HTML pattern for emailed codes and authenticator codes. */
export const CODE_PATTERN = '[0-9]{' + CODE_DIGITS + '}';

/** Keeps the digits of a typed or pasted code, so "123 456" and "123-456" both work. */
export const cleanCode = (value: string): string =>
  value.replace(/[^0-9]/g, '').slice(0, CODE_DIGITS);

const messages: Record<string, Record<string, string>> = {
  verify: {
    INVALID_CREDENTIALS:
      'That code or password is not correct, or the code has expired. Check both, or request a ' +
      'new code.',
  },
  'reset-confirm': {
    INVALID_CREDENTIALS:
      'That code is not correct or has expired. Check it, or request a new code.',
  },
  login: {
    INVALID_CREDENTIALS:
      'That email address or password is not correct. If you have just registered, verify your ' +
      'email first.',
  },
};
const RATE_LIMITED = 'Too many attempts. Please wait a while before trying again.';

/** What to tell the user when a signed-out request fails. Other codes keep their own text. */
export function identityError(mode: string, error: unknown): string {
  if (!(error instanceof Error)) return 'Request failed.';
  if (error.message === 'RATE_LIMITED') return RATE_LIMITED;
  return messages[mode]?.[error.message] ?? error.message.replaceAll('_', ' ');
}

/** The code step in progress in this tab. Never holds a password or a code. */
export type PendingStep = {
  mode: 'verify' | 'reset-confirm';
  identifier: string;
  /** When the latest code was requested (epoch milliseconds). */
  sentAt: number;
};
export const PENDING_KEY = 'ovi.pendingCode';
export const PENDING_MAX_AGE_MS = 3600000;

/** A stored step that is well formed and recent, or null. */
export function parsePending(raw: string | null, now: number): PendingStep | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const { mode, identifier, sentAt } = value as Record<string, unknown>;
    if (mode !== 'verify' && mode !== 'reset-confirm') return null;
    if (typeof identifier !== 'string' || !identifier || identifier.length > 254) return null;
    if (typeof sentAt !== 'number' || !(sentAt <= now && now - sentAt < PENDING_MAX_AGE_MS))
      return null;
    return { mode, identifier, sentAt };
  } catch {
    return null;
  }
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
/** This tab's storage; null where the browser blocks it. */
function tabStorage(): Store | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}
export function loadPending(now = Date.now(), store = tabStorage()): PendingStep | null {
  try {
    return parsePending(store?.getItem(PENDING_KEY) ?? null, now);
  } catch {
    return null;
  }
}
/** Remembers the step for a reload, or forgets it when null. */
export function savePending(step: PendingStep | null, store = tabStorage()): void {
  try {
    if (step) store?.setItem(PENDING_KEY, JSON.stringify(step));
    else store?.removeItem(PENDING_KEY);
  } catch {
    // Not remembered: a reload returns to Sign in, as before.
  }
}
