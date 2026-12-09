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
export const isSessionError = (e) =>
  e?.status === 401 && ['INVALID_TOKEN', 'SESSION_REVOKED'].includes(e.code);
