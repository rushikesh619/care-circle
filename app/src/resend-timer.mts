// Client-side resend countdown. The server enforces the same cooldown independently.
/** Matches the server's per-address resend cooldown (RESEND_COOLDOWN_MS). */
export const RESEND_COOLDOWN_SECONDS = 60;

/** Whole seconds until a resend is allowed; 0 when allowed now. */
export const resendWait = (allowedAt: number, now: number) =>
  Math.max(0, Math.ceil((allowedAt - now) / 1000));

export const resendLabel = (wait: number) =>
  wait > 0 ? 'Resend code in ' + wait + 's' : 'Resend code';
