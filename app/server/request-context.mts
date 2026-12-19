// Per-request actor for audit fields. Set from the verified access token (or the account that
// just signed in); background jobs and scripts run outside a request and act as SYSTEM.
import { AsyncLocalStorage } from 'node:async_hooks';

export const SYSTEM_ACTOR = 'SYSTEM';
export const ANONYMOUS_ACTOR = 'ANONYMOUS';
type RequestContext = { actor: unknown };
const storage = new AsyncLocalStorage<RequestContext>();

/** Runs a request handler chain with its own context (unauthenticated until setActor). */
export function runInRequest<T>(fn: () => T): T {
  return storage.run({ actor: ANONYMOUS_ACTOR }, fn);
}

/** Records the authenticated user for the rest of this request. No-op outside a request. */
export function setActor(actor: unknown): void {
  const context = storage.getStore();
  if (context) context.actor = actor;
}

export const currentActor = (): unknown => storage.getStore()?.actor ?? SYSTEM_ACTOR;
