import type { CareCommand } from './care-common';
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
const isoTime = (x: unknown): x is string =>
  typeof x === 'string' && Number.isFinite(Date.parse(x)) && new Date(x).toISOString() === x;
const positive = (x: unknown): x is number =>
  typeof x === 'number' && Number.isSafeInteger(x) && x >= 1;
function batchItems(x: unknown): { id: string; isDone: boolean }[] | null {
  if (!Array.isArray(x) || x.length < 1 || x.length > 100) return null;
  const items: unknown[] = x;
  const out: { id: string; isDone: boolean }[] = [];
  for (const item of items) {
    if (
      !record(item) ||
      !exact(item, ['id', 'isDone']) ||
      typeof item.id !== 'string' ||
      !id.test(item.id) ||
      typeof item.isDone !== 'boolean'
    )
      return null;
    out.push({ id: item.id, isDone: item.isDone });
  }
  return new Set(out.map((i) => i.id.toLowerCase())).size === out.length ? out : null;
}
/**
 * Durable retry is limited to checklist saves: the single-item toggle and the batch save. Any
 * other shape, extra field or invalid value is refused so arbitrary requests are never stored.
 */
export function checklistCommand(x: unknown): CareCommand | null {
  if (
    !record(x) ||
    !exact(x, ['path', 'method', 'body', 'version', 'key', 'group']) ||
    x.method !== 'PATCH' ||
    typeof x.path !== 'string' ||
    typeof x.key !== 'string' ||
    !uuid.test(x.key) ||
    typeof x.group !== 'string' ||
    !id.test(x.group) ||
    !positive(x.version) ||
    !record(x.body)
  )
    return null;
  const b = x.body;
  const base = { method: 'PATCH', version: x.version, key: x.key, group: x.group };
  if (/^\/tasks\/[a-f0-9]{24}\/checklist\/[a-f0-9]{24}$/i.test(x.path)) {
    if (
      !exact(b, ['assignmentVersion', 'isDone', 'clientOccurredAt']) ||
      !positive(b.assignmentVersion) ||
      typeof b.isDone !== 'boolean' ||
      !isoTime(b.clientOccurredAt)
    )
      return null;
    return {
      path: x.path,
      ...base,
      body: {
        assignmentVersion: b.assignmentVersion,
        isDone: b.isDone,
        clientOccurredAt: b.clientOccurredAt,
      },
    };
  }
  if (/^\/tasks\/[a-f0-9]{24}\/checklist$/i.test(x.path)) {
    const items = batchItems(b.items);
    if (
      !exact(b, ['assignmentVersion', 'items', 'clientOccurredAt']) ||
      !positive(b.assignmentVersion) ||
      !items ||
      !isoTime(b.clientOccurredAt)
    )
      return null;
    return {
      path: x.path,
      ...base,
      body: { assignmentVersion: b.assignmentVersion, items, clientOccurredAt: b.clientOccurredAt },
    };
  }
  return null;
}
export function expiredRetry(createdAt: unknown, now = Date.now()) {
  return (
    typeof createdAt !== 'number' ||
    !Number.isSafeInteger(createdAt) ||
    createdAt > now ||
    now - createdAt >= retryLifetime
  );
}
