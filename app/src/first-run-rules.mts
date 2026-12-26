// The "Getting started" list on Overview: four things a new care circle usually lacks. Each
// item ticks itself from the records the page has already loaded; nothing is asked from the
// server for it, and nothing here grants anything.

export type StartItemId = 'contacts' | 'medicine' | 'invite' | 'handover';

export type StartItem = {
  id: StartItemId;
  title: string;
  /** One line on what doing this gives the circle. */
  why: string;
  /** The name of the button that goes and does it. */
  action: string;
  done: boolean;
};

/** What the loaded records say about the circle; counts only. */
export type StartFacts = {
  contacts: number;
  medicines: number;
  members: number;
  handovers: number;
};

type Loaded = {
  group: { emergencyContacts: readonly unknown[] };
  medications: readonly unknown[];
  members: readonly unknown[];
  tasks: readonly unknown[];
};
export const startFacts = (snapshot: Loaded): StartFacts => ({
  contacts: snapshot.group.emergencyContacts.length,
  medicines: snapshot.medications.length,
  members: snapshot.members.length,
  handovers: snapshot.tasks.length,
});

const ITEMS: Omit<StartItem, 'done'>[] = [
  {
    id: 'contacts',
    title: 'Add emergency contacts',
    why: 'The people to call first. They are shown in the emergency details.',
    // Not "Add contacts": the editor it opens has an "Add contact" button of its own.
    action: 'Set up contacts',
  },
  {
    id: 'medicine',
    title: 'Add a medicine',
    why: 'Its doses then appear each day, ready to be marked as taken.',
    action: 'Add a medicine',
  },
  {
    id: 'invite',
    title: 'Invite family or a caregiver',
    why: 'They see what is planned and can take on handovers.',
    action: 'Invite someone',
  },
  {
    id: 'handover',
    title: 'Plan a handover',
    why: 'A visit, an appointment or a task for someone to take on.',
    action: 'Plan a handover',
  },
];
export const START_ITEM_IDS: readonly StartItemId[] = ITEMS.map((item) => item.id);

/** Whether the records show the item as done. A circle always has its creator as a member. */
function doneNow(id: StartItemId, facts: StartFacts): boolean {
  if (id === 'contacts') return facts.contacts > 0;
  if (id === 'medicine') return facts.medicines > 0;
  if (id === 'invite') return facts.members > 1;
  return facts.handovers > 0;
}

/**
 * The list in its fixed order. An item is done when the records show it, or when this device
 * saw it done before (`remembered`): the page loads open handovers and current medicines only,
 * so a first handover that was completed would otherwise come back as "to do".
 */
export function startItems(facts: StartFacts, remembered: readonly StartItemId[]): StartItem[] {
  return ITEMS.map((item) => ({
    ...item,
    done: doneNow(item.id, facts) || remembered.includes(item.id),
  }));
}

/** The ids to remember after this look at the records: what was remembered, plus what is done. */
export function rememberedAfter(items: readonly StartItem[]): StartItemId[] {
  return items.filter((item) => item.done).map((item) => item.id);
}

export function startProgress(items: readonly StartItem[]): {
  done: number;
  total: number;
  text: string;
} {
  const done = items.filter((item) => item.done).length;
  return { done, total: items.length, text: done + ' of ' + items.length + ' done' };
}

/**
 * Whether Overview shows the list at all: to the circle's administrator, while online (every
 * action needs the server), until all four are done. Family members and caregivers arrive in a
 * circle someone else is setting up, so they are not given its to-do list.
 */
export function showsStartList(
  role: string,
  online: boolean,
  items: readonly StartItem[],
): boolean {
  return role === 'PRIMARY_ADMIN' && online && items.some((item) => !item.done);
}

/** What this device keeps for one person in one circle: ids of done items and "folded away". */
export type StartMemory = { hidden: boolean; done: StartItemId[] };
export const NO_START_MEMORY: StartMemory = { hidden: false, done: [] };

type Store = Pick<Storage, 'getItem' | 'setItem'>;
export const START_PREFIX = 'ovi.getting-started.v1:';
const recordId = /^[a-f0-9]{24}$/i;
const key = (user: string, group: string): string | null =>
  recordId.test(user) && recordId.test(group) ? START_PREFIX + user + ':' + group : null;

function browserStore(): Store | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Structural check of what was stored; anything unexpected is dropped, never trusted. */
export function parseStartMemory(raw: string | null): StartMemory {
  if (!raw) return NO_START_MEMORY;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return NO_START_MEMORY;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return NO_START_MEMORY;
  const hidden: unknown = Reflect.get(value, 'hidden'),
    done: unknown = Reflect.get(value, 'done');
  return {
    hidden: hidden === true,
    done: Array.isArray(done) ? START_ITEM_IDS.filter((id) => done.includes(id)) : [],
  };
}

export function loadStartMemory(
  user: string,
  group: string,
  store: Store | null = browserStore(),
): StartMemory {
  const at = key(user, group);
  if (!at) return NO_START_MEMORY;
  try {
    return parseStartMemory(store?.getItem(at) ?? null);
  } catch {
    return NO_START_MEMORY;
  }
}

/** Keeps the memory on this device; a browser that blocks storage only forgets it on reload. */
export function saveStartMemory(
  user: string,
  group: string,
  memory: StartMemory,
  store: Store | null = browserStore(),
): void {
  const at = key(user, group);
  if (!at) return;
  try {
    store?.setItem(
      at,
      JSON.stringify({
        hidden: memory.hidden,
        done: START_ITEM_IDS.filter((id) => memory.done.includes(id)),
      }),
    );
  } catch {
    // Storage is full or blocked: the list still works for this visit.
  }
}

/** Whether two memories say the same, so nothing is written when nothing changed. */
export const sameStartMemory = (a: StartMemory, b: StartMemory): boolean =>
  a.hidden === b.hidden &&
  a.done.length === b.done.length &&
  a.done.every((id) => b.done.includes(id));
