// Unsaved checklist ticks, kept per user and care circle so they survive tab switches and page
// reloads until the user saves or discards them. Stores only task and item ids, booleans and the
// assignment version: no labels, notes or other care content. Cleared on sign-out.
export type ChecklistDraft = { assignmentVersion: number; items: Record<string, boolean> };
type Drafts = Record<string, ChecklistDraft>;
type TaskChecklist = {
  id: string;
  assignmentVersion: number;
  checklist: { id: string; isDone: boolean }[];
};
export type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key'> & {
  readonly length: number;
};

export const DRAFT_PREFIX = 'carecircle.checklist-drafts.v1:';
const id = /^[a-f0-9]{24}$/i;
const memory = new Map<string, string>();

function browserStorage(): DraftStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}
const storageKey = (user: string, group: string) => DRAFT_PREFIX + user + ':' + group;

/** Structural check of stored JSON; anything unexpected is dropped, never trusted. */
export function parseDrafts(raw: string | null): Drafts {
  if (!raw) return {};
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const out: Drafts = {};
  for (const [task, draft] of Object.entries(value)) {
    if (!id.test(task) || typeof draft !== 'object' || draft === null) continue;
    const version: unknown = Reflect.get(draft, 'assignmentVersion');
    const items: unknown = Reflect.get(draft, 'items');
    if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) continue;
    if (typeof items !== 'object' || items === null || Array.isArray(items)) continue;
    const clean: Record<string, boolean> = {};
    for (const [item, done] of Object.entries(items))
      if (id.test(item) && typeof done === 'boolean') clean[item] = done;
    if (Object.keys(clean).length) out[task] = { assignmentVersion: version, items: clean };
  }
  return out;
}

function read(user: string, group: string, storage: DraftStorage | null): Drafts {
  const key = storageKey(user, group);
  try {
    if (storage) return parseDrafts(storage.getItem(key));
  } catch {
    // Storage can be blocked or throw; fall back to this page's memory copy.
  }
  return parseDrafts(memory.get(key) ?? null);
}

function write(user: string, group: string, drafts: Drafts, storage: DraftStorage | null) {
  const key = storageKey(user, group),
    empty = Object.keys(drafts).length === 0,
    value = JSON.stringify(drafts);
  if (empty) memory.delete(key);
  else memory.set(key, value);
  try {
    if (!storage) return;
    if (empty) storage.removeItem(key);
    else storage.setItem(key, value);
  } catch {
    // Quota or privacy mode: the memory copy still survives tab switches in this page.
  }
}

/** Items in the draft that differ from the server, for the current assignment only. */
export function pendingChanges(task: TaskChecklist, draft: ChecklistDraft | undefined) {
  if (!draft || draft.assignmentVersion !== task.assignmentVersion) return [];
  return task.checklist
    .filter((i) => Object.hasOwn(draft.items, i.id) && draft.items[i.id] !== i.isDone)
    .map((i) => ({ id: i.id, isDone: draft.items[i.id] }));
}

export function loadDraft(
  user: string,
  group: string,
  task: TaskChecklist,
  storage: DraftStorage | null = browserStorage(),
): ChecklistDraft | undefined {
  const draft = read(user, group, storage)[task.id];
  if (!draft) return undefined;
  // A changed assignment invalidates the draft; it was made for a different handover state.
  if (draft.assignmentVersion !== task.assignmentVersion || !pendingChanges(task, draft).length) {
    saveDraft(user, group, task, undefined, storage);
    return undefined;
  }
  return draft;
}

/** Records one tick; returns the updated draft, or undefined when it matches the server again. */
export function toggleDraft(
  user: string,
  group: string,
  task: TaskChecklist,
  itemId: string,
  isDone: boolean,
  storage: DraftStorage | null = browserStorage(),
): ChecklistDraft | undefined {
  const current = loadDraft(user, group, task, storage);
  const items = { ...(current?.items ?? {}), [itemId]: isDone };
  const next = { assignmentVersion: task.assignmentVersion, items };
  const kept = pendingChanges(task, next).length ? next : undefined;
  saveDraft(user, group, task, kept, storage);
  return kept;
}

export function saveDraft(
  user: string,
  group: string,
  task: Pick<TaskChecklist, 'id'>,
  draft: ChecklistDraft | undefined,
  storage: DraftStorage | null = browserStorage(),
) {
  const drafts = read(user, group, storage);
  if (draft) drafts[task.id] = draft;
  else delete drafts[task.id];
  write(user, group, drafts, storage);
}

/** Removes every saved draft in this browser, for every account (used on sign-out). */
export function clearAllDrafts(storage: DraftStorage | null = browserStorage()) {
  memory.clear();
  try {
    if (!storage) return;
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith(DRAFT_PREFIX)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    // Nothing further can be removed when storage is unavailable.
  }
}
