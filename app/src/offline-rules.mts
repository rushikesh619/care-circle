// Offline read-only workspace (Phase 4, AC-06). The last authorized snapshot stays in memory
// after the connection drops; nothing here is written to storage.

/** Sections that work from the in-memory snapshot. Every other section needs a connection. */
export const OFFLINE_TABS: readonly string[] = ['Overview', 'Team', 'Medications', 'Sync'];

/** Cached records are shown for at most 24 hours after the last confirmed snapshot (doc 04). */
export const OFFLINE_CACHE_LIFETIME_MS = 24 * 3600000;

export function offlineTab(tab: string): boolean {
  return OFFLINE_TABS.includes(tab);
}

/** True when a snapshot confirmed at `serverTime` may still be shown offline at `now`. */
export function offlineSnapshotUsable(serverTime: string, now = Date.now()): boolean {
  const at = Date.parse(serverTime);
  return Number.isFinite(at) && now - at <= OFFLINE_CACHE_LIFETIME_MS;
}

/** "just now", "5 minutes ago", "2 hours ago": how old the offline records are. */
export function syncAge(serverTime: string, now = Date.now()): string {
  const at = Date.parse(serverTime);
  if (!Number.isFinite(at)) return 'at an unknown time';
  const minutes = Math.floor(Math.max(0, now - at) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return minutes === 1 ? '1 minute ago' : minutes + ' minutes ago';
  const hours = Math.floor(minutes / 60);
  return hours === 1 ? '1 hour ago' : hours + ' hours ago';
}

/** The server could not be reached: fetch failed on the network or the request timed out. */
export class ConnectionError extends Error {
  constructor() {
    super('NETWORK_UNAVAILABLE');
    this.name = 'ConnectionError';
  }
}
/** What fetch threw, as ConnectionError unless the caller aborted the request on purpose. */
export function connectionFailure(e: unknown): unknown {
  const name = typeof e === 'object' && e !== null ? (e as { name?: unknown }).name : undefined;
  return name === 'AbortError' ? e : new ConnectionError();
}
export function isConnectionFailure(e: unknown): boolean {
  return e instanceof ConnectionError;
}
