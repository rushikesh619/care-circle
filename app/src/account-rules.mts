// Client-side checks for Account security. The server repeats every rule.
type RequestLike = { type: string; status: string };

export const DELETE_CONFIRMATION = 'DELETE';
export const RECOVERY_WARNING_AT = 3;

/** First problem with a password change form, or null when it can be sent. */
export function passwordProblem(current: string, next: string, confirm: string): string | null {
  if (!current) return 'Enter your current password.';
  if (next.length < 12) return 'The new password needs at least 12 characters.';
  if (next.length > 128) return 'The new password can have at most 128 characters.';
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
    'CareCircle recovery codes',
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
