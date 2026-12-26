// Why a session cannot be used: withdrawn, or simply run out. The difference matters to the
// device: on SESSION_REVOKED it erases what it kept (the saved emergency details), on
// SESSION_EXPIRED it keeps them and asks the person to sign in again (docs/04, "Session checks
// while offline").

/**
 * How long the server can still tell an ordinary expiry from a withdrawal after a session ran
 * out. For this long the last renewal token of the session is kept (as a hash) and the browser
 * keeps presenting its cookie, so a later "sign out of all devices", password change or account
 * closure still reaches a device whose session had already expired. After it, the server no
 * longer knows the device and answers as for a withdrawn session. With the 30-day session this
 * stays under the 400-day limit browsers put on a cookie's life.
 */
export const EXPIRED_SESSION_MEMORY_MS = 365 * 86400000;

type Timed = { expiresAt: Date; revokedAt?: Date | null };
export type SessionState = 'live' | 'expired' | 'revoked';

/**
 * The state of a session, optionally together with the renewal token that was presented for it.
 * A missing record counts as withdrawn: the server cannot vouch for what it does not know.
 * Withdrawal wins over expiry, so a session that ran out and was then revoked reads as revoked.
 */
export function sessionState(
  session: Timed | null | undefined,
  now: Date,
  token?: Timed | null,
): SessionState {
  if (!session || session.revokedAt) return 'revoked';
  if (token !== undefined && (!token || token.revokedAt)) return 'revoked';
  if (+session.expiresAt <= +now || (token && +token.expiresAt <= +now)) return 'expired';
  return 'live';
}

/** The error code for a session that is not live. */
export const sessionRefusal = (state: Exclude<SessionState, 'live'>) =>
  state === 'expired' ? 'SESSION_EXPIRED' : 'SESSION_REVOKED';

/** When the newest renewal token of a session may be deleted. */
export const renewalTokenPurgeAfter = (sessionExpiresAt: Date) =>
  new Date(+sessionExpiresAt + EXPIRED_SESSION_MEMORY_MS);

/** How long the browser keeps the renewal cookie, in milliseconds from `now`. */
export const renewalCookieMaxAge = (sessionExpiresAt: Date, now: number) =>
  Math.max(0, +sessionExpiresAt - now) + EXPIRED_SESSION_MEMORY_MS;
