// The one switch between the synthetic flow and the real flow (owner decision, 20 Dec 2026).
// APP_ENV=dev (or unset) keeps every synthetic-data rule: fictional identifiers and phone
// numbers, the test consent notice and records flagged synthetic. APP_ENV=stage or production
// turns those rules off so real people and real care data can be entered. Nothing else may
// decide this: every rule that differs between the flows asks this module.
export type AppEnv = 'dev' | 'stage' | 'production';
export const appEnvs: readonly AppEnv[] = ['dev', 'stage', 'production'];

/** The deployment environment. Unset means dev; anything else unknown stops the process. */
export function appEnv(env: NodeJS.ProcessEnv = process.env): AppEnv {
  const value = (env.APP_ENV ?? '').trim().toLowerCase();
  if (value === '') return 'dev';
  const known = appEnvs.find((x) => x === value);
  if (!known) throw new Error('APP_ENV must be dev, stage or production.');
  // QA infrastructure and test runs are built around synthetic fixtures and must never run the
  // real flow, whatever the surrounding environment says.
  if (known !== 'dev' && (env.CARE_CIRCLE_STAGE === 'synthetic-qa' || env.NODE_ENV === 'test'))
    throw new Error('APP_ENV must be dev for QA and test runs.');
  return known;
}

/** True when real people and real care data may be entered (stage and production). */
export const realFlow = (env: NodeJS.ProcessEnv = process.env): boolean => appEnv(env) !== 'dev';

/** What clients are told: which flow to render. */
export const dataMode = (env: NodeJS.ProcessEnv = process.env): 'synthetic' | 'real' =>
  realFlow(env) ? 'real' : 'synthetic';

/**
 * Query filter for users and care circles. The synthetic flow sees only records flagged
 * synthetic, exactly as before. The real flow sees every record, so accounts and circles made
 * during the pilot keep working (owner decision: existing test data stays visible).
 */
export const syntheticOnly = (env: NodeJS.ProcessEnv = process.env): { synthetic?: true } =>
  realFlow(env) ? {} : { synthetic: true };

/**
 * Fixed code accepted for email verification, password reset and MFA in the synthetic flow, so
 * a tester need not read the emailed code or open an authenticator. The request contract
 * requires at least 6 characters and an exactly-6-digit MFA code, so it is six ones, not four.
 * Accepted only when APP_ENV is dev: stage and production behave identically and always require
 * a real code (owner decision, 24 Dec 2026).
 */
export const TEST_CODE = '111111';

/** Whether the fixed test code is accepted in this environment (dev only). */
export const testCodeActive = (env: NodeJS.ProcessEnv = process.env): boolean =>
  appEnv(env) === 'dev';

/** Whether `code` should be accepted as a valid test code in this environment. */
export const acceptsTestCode = (code: unknown, env: NodeJS.ProcessEnv = process.env): boolean =>
  testCodeActive(env) && code === TEST_CODE;

/**
 * Indian numbers, the only ones the real flow stores (Ovi operates in India only; owner
 * decision, 24 Dec 2026). Mobile: +91 and 10 digits starting 6–9. Landline: "+91 STD NUMBER",
 * the STD code without its 0 (2–4 digits, first 1–8) and the number (6–8 digits, first 2–9),
 * 10 digits together. Same rule as the client's src/phone-rules.mts.
 */
const indianMobile = /^\+91[6-9]\d{9}$/;
const indianLandline = /^\+91 ([1-8]\d{1,3}) ([2-9]\d{5,7})$/;
export function indianPhone(phone: string): boolean {
  if (indianMobile.test(phone)) return true;
  const m = indianLandline.exec(phone);
  return m !== null && m[1].length + m[2].length === 10;
}
/** Reserved fictional numbers, the only ones the synthetic flow accepts. */
export const fictionalPhone = /^\+120255501\d{2}$/;

/** Whether a phone number may be stored in the current flow. */
export const phoneAllowed = (phone: string, env: NodeJS.ProcessEnv = process.env): boolean =>
  realFlow(env) ? indianPhone(phone) : fictionalPhone.test(phone);
/** Error code for a refused phone number in the current flow. */
export const phoneRefusal = (env: NodeJS.ProcessEnv = process.env): string =>
  realFlow(env) ? 'VALIDATION_FAILED' : 'SYNTHETIC_PHONE_REQUIRED';
