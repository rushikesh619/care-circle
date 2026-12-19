// Identity challenge timing shared by the server and (as a mirrored constant) the browser.
/** Lifetime of an emailed or operator-issued code. */
export const CHALLENGE_TTL_MS = 600000;
/** Minimum gap between two codes of the same purpose for one account (resend cooldown). */
export const RESEND_COOLDOWN_MS = 60000;
