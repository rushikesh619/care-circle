// Rules for the Timeline page: what an entry is called and which family it belongs to, how
// entries are gathered under the day they happened on the care circle's clock, what time a card
// shows, and which of three messages an empty list gets. Pure, so every rule is unit-tested.
import type { Timeline } from './api-types';
import { timeAgo } from './notification-text.mts';

export const eventLabels: Record<string, string> = {
  GROUP_CREATED: 'Care circle created',
  MEMBER_JOINED: 'Member joined',
  MEMBER_REMOVED: 'Member removed',
  TASK_COMPLETED: 'Handover completed',
  TASK_CORRECTED: 'Handover outcome corrected',
  DOCUMENT_UPLOADED: 'Document uploaded',
  MEDICATION_STARTED: 'Medicine added',
  MEDICATION_UPDATED: 'Medicine updated',
  MEDICATION_STOPPED: 'Medicine stopped',
  EMERGENCY_NOTE: 'Coordination note',
};

/** A readable name for an entry type, also one this table does not know yet. */
export const eventLabel = (type: string): string =>
  eventLabels[type] ??
  (type ? type.charAt(0) + type.slice(1).toLowerCase().replaceAll('_', ' ') : 'Activity');

/** The five kinds of entry; each has its own colour and icon. */
export type EventFamily = 'handover' | 'medicine' | 'people' | 'document' | 'note';

export function eventFamily(type: string): EventFamily {
  if (type.startsWith('MEDICATION_')) return 'medicine';
  if (type.startsWith('TASK_')) return 'handover';
  if (type.startsWith('DOCUMENT_')) return 'document';
  if (type === 'EMERGENCY_NOTE') return 'note';
  return 'people';
}

/** Where an entry leads: a page of the care circle, and on it the one record the entry is about. */
export type EntryTarget = {
  page: 'Handovers' | 'Medications' | 'Vault' | 'Team';
  /** The handover, medicine or document; none for an entry about the team. */
  record?: string;
  /** The words on the entry's button. */
  action: string;
};

const recordId = /^[0-9a-f]{24}$/;

/**
 * The record an entry is about, for its "Open" button. The server lists an entry only while
 * the person may read what it is about, so the button is offered for every entry that names a
 * record. A note is its own record and the circle's creation has none: they have no button.
 */
export function entryTarget(entry: {
  entryType: string;
  sourceType: string;
  referenceId: string;
}): EntryTarget | null {
  const record = recordId.test(entry.referenceId) ? entry.referenceId : '';
  switch (entry.sourceType) {
    case 'TASK':
      return record ? { page: 'Handovers', record, action: 'Open handover' } : null;
    case 'MEDICATION':
      return record ? { page: 'Medications', record, action: 'Open medicine' } : null;
    case 'DOCUMENT':
      return record ? { page: 'Vault', record, action: 'Open document' } : null;
    default:
      // Joining and leaving are about the team; its page shows who is in it now.
      return entry.entryType === 'MEMBER_JOINED' || entry.entryType === 'MEMBER_REMOVED'
        ? { page: 'Team', action: 'Open Team' }
        : null;
  }
}

/** What the text under an entry is, by family. */
export function summaryLabel(family: EventFamily): string {
  if (family === 'handover') return 'Outcome summary';
  if (family === 'medicine') return 'Recorded instructions';
  return 'Note';
}

/**
 * Who an entry was recorded by: the name sent with it, else the member's name, else "A member"
 * for someone no longer in the circle. Empty when nobody is named, so that the card leaves the
 * line out instead of saying "Not recorded".
 */
export function entryActor(
  entry: Pick<Timeline, 'actorName' | 'actorId'>,
  members: readonly { userId: string; name: string }[],
): string {
  if (entry.actorName) return entry.actorName;
  if (!entry.actorId) return '';
  return members.find((m) => m.userId === entry.actorId)?.name ?? 'A member';
}

/** The calendar day ("YYYY-MM-DD") of a moment on a time zone's clock; '' when unreadable. */
export function dayIn(iso: string, zone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(+at)) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(at);
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((p) => p.type === type)?.value ?? '';
    return part('year') + '-' + part('month') + '-' + part('day');
  } catch {
    return '';
  }
}

const dayNumber = (day: string): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000 : null;
};

/**
 * "Today", "Yesterday", or the date in full ("Saturday, 12 December 2026"). The date is put
 * together from its parts, because browsers do not agree on the comma after the weekday.
 */
export function dayHeading(day: string, today: string): string {
  const at = dayNumber(day),
    now = dayNumber(today);
  if (at === null) return 'Earlier';
  if (now !== null && at === now) return 'Today';
  if (now !== null && at === now - 1) return 'Yesterday';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).formatToParts(at * 86_400_000);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';
  return part('weekday') + ', ' + part('day') + ' ' + part('month') + ' ' + part('year');
}

export type DayGroup<T> = { day: string; heading: string; entries: T[] };

/**
 * Entries under the day they happened, in the order given. The list arrives sorted by time,
 * so a day's entries are next to each other whichever way it is sorted.
 */
export function groupByDay<T extends { occurredAt: string }>(
  entries: readonly T[],
  zone: string,
  now: Date = new Date(),
): DayGroup<T>[] {
  const today = dayIn(now.toISOString(), zone),
    groups: DayGroup<T>[] = [];
  for (const entry of entries) {
    const day = dayIn(entry.occurredAt, zone),
      last = groups[groups.length - 1];
    if (last && last.day === day) last.entries.push(entry);
    else groups.push({ day, heading: dayHeading(day, today), entries: [entry] });
  }
  return groups;
}

/**
 * The time on a card, on the circle's clock: the day is in the heading above it. An entry from
 * today also says how long ago ("9:12 am · 2 hours ago").
 */
export function entryTime(iso: string, zone: string, now: Date = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(+at)) return '';
  let time: string;
  try {
    // Put together from its parts, so that the spacing and the case of "am" do not depend on
    // the browser's version of the locale data.
    const parts = new Intl.DateTimeFormat('en-IN', {
      timeZone: zone,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).formatToParts(at);
    const part = (type: string) => parts.find((x) => x.type === type)?.value ?? '';
    time = part('hour') + ':' + part('minute') + ' ' + part('dayPeriod').toLowerCase();
  } catch {
    return '';
  }
  if (dayIn(iso, zone) !== dayIn(now.toISOString(), zone)) return time;
  const ago = timeAgo(iso, +now);
  return ago ? time + ' · ' + ago : time;
}

export type TimelineEmpty = 'failed' | 'filtered' | 'new';

/**
 * Why the list is empty: it could not be loaded, the filters leave nothing, or nothing has
 * happened in this circle yet. A failed load comes first: then nothing is known.
 */
export function timelineEmpty(state: { failed: boolean; filtered: boolean }): TimelineEmpty {
  return state.failed ? 'failed' : state.filtered ? 'filtered' : 'new';
}

/** How many filters narrow the list (the sort order is not one). */
export function filterCount(values: Readonly<Record<string, string | undefined>>): number {
  return Object.values(values).filter((v) => (v ?? '').trim() !== '').length;
}

/** The longest note the server takes. */
export const NOTE_MAX = 2000;
