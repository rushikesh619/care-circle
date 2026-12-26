// Client-side checks for Account security. The server repeats every rule.
type RequestLike = { type: string; status: string };

export const DELETE_CONFIRMATION = 'DELETE';
export const RECOVERY_WARNING_AT = 3;
export const RECOVERY_FILE_NAME = 'ovi-recovery-codes.txt';
/** Shown when someone chooses a recovery code at sign-in or in the confirmation prompt. */
export const RECOVERY_CODE_HELP =
  'Use one of the 10 one-time codes (like ABCD-EFGH-JKLM) you saved when you set up two-step ' +
  'sign-in: the file ' +
  RECOVERY_FILE_NAME +
  ', a copy, or a printout. Each code works once. ' +
  'No codes saved? You need your authenticator app to sign in; contact the pilot team for help.';

/** Shortest and longest password the server accepts (server/identity.mts, passwordHash). */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
/** The rule as shown under a field where a new password is chosen. */
export const PASSWORD_RULE = PASSWORD_MIN_LENGTH + ' characters or more';

/** First problem with a password change form, or null when it can be sent. */
export function passwordProblem(current: string, next: string, confirm: string): string | null {
  if (!current) return 'Enter your current password.';
  if (next.length < PASSWORD_MIN_LENGTH)
    return 'The new password needs at least ' + PASSWORD_MIN_LENGTH + ' characters.';
  if (next.length > PASSWORD_MAX_LENGTH)
    return 'The new password can have at most ' + PASSWORD_MAX_LENGTH + ' characters.';
  if (next === current) return 'Choose a password different from the current one.';
  if (next !== confirm) return 'The two new passwords do not match.';
  return null;
}
/** A display name to send, or null when it is empty, too long or unchanged. */
export function nameToSave(value: string, current: string): string | null {
  const name = value.trim();
  return name && name.length <= 200 && name !== current ? name : null;
}
/** Plain-text file the user can keep with their recovery codes. */
export function recoveryCodesText(codes: string[], createdAt: string): string {
  return [
    'Ovi recovery codes',
    'Created ' + new Date(createdAt).toISOString(),
    'Each code signs you in once when your authenticator is unavailable.',
    'Generating new codes makes all of these stop working.',
    '',
    ...codes,
    '',
  ].join('\n');
}
/** The account's deletion request still waiting for review, if any. */
export function openDeletion<T extends RequestLike>(items: T[]): T | undefined {
  return items.find(
    (r) => r.type === 'DELETE' && (r.status === 'PENDING' || r.status === 'IN_REVIEW'),
  );
}
