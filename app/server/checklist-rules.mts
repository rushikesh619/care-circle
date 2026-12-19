// Batch checklist update: the browser keeps checklist ticks as a local draft and saves them in
// one request. Only items whose state actually changes are stamped as modified.
import { ensure } from './rules.mts';

export const MAX_CHECKLIST_BATCH = 100;
const itemId = /^[a-f0-9]{24}$/i;

export type ChecklistChange = { id: string; isDone: boolean };
type StoredItem = {
  id: unknown;
  isDone: boolean;
  modifiedAt?: unknown;
  modifiedBy?: unknown;
  doneAt?: unknown;
  doneBy?: unknown;
};

/** Validates a request's `items` array: 1-100 unique item ids with boolean states. */
export function checklistChanges(raw: unknown): ChecklistChange[] {
  ensure(
    Array.isArray(raw) && raw.length > 0 && raw.length <= MAX_CHECKLIST_BATCH,
    400,
    'INVALID_REQUEST',
  );
  const seen = new Set<string>();
  return raw.map((entry: unknown) => {
    ensure(
      typeof entry === 'object' &&
        entry !== null &&
        'id' in entry &&
        'isDone' in entry &&
        typeof entry.id === 'string' &&
        itemId.test(entry.id) &&
        typeof entry.isDone === 'boolean',
      400,
      'INVALID_REQUEST',
    );
    const id = entry.id.toLowerCase();
    ensure(!seen.has(id), 422, 'VALIDATION_FAILED');
    seen.add(id);
    return { id, isDone: entry.isDone };
  });
}

/**
 * Applies changes to a stored checklist. Every referenced item must exist (404). Items whose
 * state already matches are left untouched; at least one item must change (409 NO_CHANGES), so a
 * stale draft never produces an empty revision.
 */
export function applyChecklistBatch<T extends StoredItem>(
  checklist: T[],
  changes: ChecklistChange[],
  actor: unknown,
  now: Date,
): { checklist: T[]; anyDone: boolean } {
  // anyDone: at least one item newly ticked, which moves the task to IN_PROGRESS.
  const wanted = new Map(changes.map((x) => [x.id, x.isDone]));
  const known = new Set(checklist.map((x) => String(x.id).toLowerCase()));
  ensure(
    changes.every((x) => known.has(x.id)),
    404,
    'RESOURCE_NOT_FOUND',
  );
  let changed = 0,
    anyDone = false;
  const next = checklist.map((item) => {
    const target = wanted.get(String(item.id).toLowerCase());
    if (target === undefined || target === item.isDone) return item;
    changed++;
    anyDone ||= target;
    return {
      ...item,
      isDone: target,
      modifiedAt: now,
      modifiedBy: actor,
      ...(target ? { doneAt: now, doneBy: actor } : { doneAt: null, doneBy: null }),
    };
  });
  ensure(changed > 0, 409, 'NO_CHANGES');
  return { checklist: next, anyDone };
}
