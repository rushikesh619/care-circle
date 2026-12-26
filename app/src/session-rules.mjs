export function sessionIdentity(token) {
  try {
    const b = token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
    const p = JSON.parse(atob(b));
    return typeof p.sub === 'string' && typeof p.sid === 'string' ? p.sub + ':' + p.sid : null;
  } catch {
    return null;
  }
}
export function selectGroup(groups, previous) {
  return groups.some((g) => g.id === previous) ? previous : groups[0]?.id || '';
}
export const isRevokedGroup = (e) =>
  e?.status === 403 && ['NOT_GROUP_MEMBER', 'CONSENT_REQUIRED'].includes(e.code);
// Every way the server says "this session cannot be used": the person has to sign in again.
export const isSessionError = (e) =>
  e?.status === 401 && ['INVALID_TOKEN', 'SESSION_REVOKED', 'SESSION_EXPIRED'].includes(e.code);
// The session ran out and nobody withdrew it: what this device saved for emergencies stays.
// Any other refusal (withdrawn, unknown to the server, no cookie) erases it.
export const isSessionExpiry = (e) => e?.status === 401 && e.code === 'SESSION_EXPIRED';
