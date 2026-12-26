export function sessionIdentity(token: string): string | null;
export function selectGroup(groups: { id: string }[], previous: string): string;
export function isRevokedGroup(e: unknown): boolean;
export function isSessionError(e: unknown): boolean;
export function isSessionExpiry(e: unknown): boolean;
