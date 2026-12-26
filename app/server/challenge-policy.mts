// Identity challenge timing shared by the server and (as a mirrored constant) the browser.
/** Lifetime of an emailed or operator-issued code. */
export const CHALLENGE_TTL_MS = 600000;
/** Minimum gap between two codes of the same purpose for one account (resend cooldown). */
export const RESEND_COOLDOWN_MS = 60000;
/** Digits in an emailed or operator-issued code. */
export const CHALLENGE_CODE_DIGITS = 6;
/**
 * Code entries accepted per account, purpose and UTC day, on top of the 8 per ten minutes. Six
 * digits are only a million combinations, so a patient guesser must also be held over the day.
 */
export const CODE_ATTEMPTS_PER_DAY = 30;
export const DAY_MS = 86400000;
/** Whether a value has the form of an issued code. */
export const isChallengeCode = (code: string): boolean =>
  code.length === CHALLENGE_CODE_DIGITS && /^[0-9]+$/.test(code);
