import type { CareCommand } from './CareModules';
export const retryLifetime = 7 * 86400000;
const id = /^[a-f0-9]{24}$/i;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const record = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const exact = (x: Record<string, unknown>, keys: string[]) =>
  Object.keys(x).length === keys.length && keys.every((k) => Object.hasOwn(x, k));
export function journalIdentity(x: unknown): x is string {
  return (
    typeof x === 'string' &&
    x.split(':').length === 2 &&
    x.split(':').every((part) => id.test(part))
  );
}
export function checklistCommand(x: unknown): CareCommand | null {
  if (
    !record(x) ||
    !exact(x, ['path', 'method', 'body', 'version', 'key', 'group']) ||
    x.method !== 'PATCH' ||
    typeof x.path !== 'string' ||
    !/^\/tasks\/[a-f0-9]{24}\/checklist\/[a-f0-9]{24}$/i.test(x.path) ||
    typeof x.key !== 'string' ||
    !uuid.test(x.key) ||
    typeof x.group !== 'string' ||
    !id.test(x.group) ||
    typeof x.version !== 'number' ||
    !Number.isSafeInteger(x.version) ||
    x.version < 1 ||
    !record(x.body) ||
    !exact(x.body, ['assignmentVersion', 'isDone', 'clientOccurredAt'])
  )
    return null;
  const b = x.body;
  if (
    typeof b.assignmentVersion !== 'number' ||
    !Number.isSafeInteger(b.assignmentVersion) ||
    b.assignmentVersion < 1 ||
    typeof b.isDone !== 'boolean' ||
    typeof b.clientOccurredAt !== 'string' ||
    !Number.isFinite(Date.parse(b.clientOccurredAt)) ||
    new Date(b.clientOccurredAt).toISOString() !== b.clientOccurredAt
  )
    return null;
  return {
    path: x.path,
    method: 'PATCH',
    version: x.version,
    key: x.key,
    group: x.group,
    body: {
      assignmentVersion: b.assignmentVersion,
      isDone: b.isDone,
      clientOccurredAt: b.clientOccurredAt,
    },
  };
}
export function expiredRetry(createdAt: unknown, now = Date.now()) {
  return (
    typeof createdAt !== 'number' ||
    !Number.isSafeInteger(createdAt) ||
    createdAt > now ||
    now - createdAt >= retryLifetime
  );
}
