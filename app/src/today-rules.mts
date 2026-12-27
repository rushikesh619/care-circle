// What the Today page (Overview) shows, worked out from the records the workspace has already
// loaded: nothing here asks the server for anything. Pure functions, tested in
// tests/today-rules.test.mjs.
import { timeUntil } from './handover-card-rules.mts';
import { clockIn, shiftDay, todayIn } from './medication-rules.mts';

/** At most this many lines in "Needs attention"; the rest is counted ("and 3 more"). */
export const ATTENTION_LIMIT = 5;
/** How many handovers and coming doses the page lists before "See all". */
export const NEXT_HANDOVERS = 3;
export const COMING_DOSES = 3;
/** The join-request count is read up to this figure (nav-rules.mts, WAITING_LIMIT). */
const WAITING_CAP = 10;

export type TodayTask = {
  id: string;
  title: string;
  scheduledAt: string;
  assigneeId: string | null;
  assignmentStatus: string;
  executionStatus: string;
  isOverdue: boolean;
};
export type TodayDose = {
  id: string;
  doseType: string;
  status: string;
  scheduledAt?: string | null;
  medicationName: string;
  dosage: string;
  instructions: string;
};
/** Where a line of the page leads. */
export type TodayTarget =
  | { page: 'Handovers'; taskId?: string }
  | { page: 'Medications' | 'Vault' | 'Team' };

const dayNumber = (day: string): number | null => {
  const at = Date.parse(day + 'T00:00:00Z');
  return Number.isFinite(at) ? Math.round(at / 86_400_000) : null;
};
const parts = (options: Intl.DateTimeFormatOptions, at: Date | number) => {
  const found = new Intl.DateTimeFormat('en-GB', options).formatToParts(at);
  return (type: Intl.DateTimeFormatPartTypes) => found.find((p) => p.type === type)?.value ?? '';
};

/**
 * The date under the page's title, on the care circle's clock: "Sunday, 27 December". Put
 * together from its parts, so every browser writes it the same way.
 */
export function todayLine(zone: string, now: Date = new Date()): string {
  const day = dayNumber(todayIn(zone, now));
  if (day === null) return '';
  const part = parts(
    { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' },
    day * 86_400_000,
  );
  return part('weekday') + ', ' + part('day') + ' ' + part('month');
}

/**
 * When a handover is planned, the way a person would say it on the care circle's clock:
 * "Today, 4:30 PM", "Tomorrow, 10:00 AM", "Yesterday, 5:00 PM", otherwise "Tue 29 Dec, 10:00 AM".
 */
export function whenText(iso: string, zone: string, now: Date = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(+at)) return '';
  const day = dayNumber(todayIn(zone, at)),
    today = dayNumber(todayIn(zone, now)),
    clock = clockIn(iso, zone);
  if (day === null || today === null) return clock;
  const distance = day - today;
  let name: string;
  if (distance === 0) name = 'Today';
  else if (distance === 1) name = 'Tomorrow';
  else if (distance === -1) name = 'Yesterday';
  else {
    const part = parts(
      { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' },
      day * 86_400_000,
    );
    name = part('weekday') + ' ' + part('day') + ' ' + part('month');
  }
  return clock ? name + ', ' + clock : name;
}

const open = (t: TodayTask) => !['COMPLETED', 'CANCELLED'].includes(t.executionStatus);
const bySchedule = (a: TodayTask, b: TodayTask) =>
  Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt) || (a.id < b.id ? -1 : 1);

export type HandoverLine = {
  id: string;
  title: string;
  /** "Today, 4:30 PM · in 2 hours · Meera Joshi" */
  detail: string;
  /** The one word that matters most about it, and its colour. */
  status: string;
  tone: 'danger' | 'warning' | 'info' | 'accepted' | 'progress';
};

/**
 * The next open handovers, soonest first (an overdue one is the soonest of all). The workspace
 * holds the open handovers planned for today and the six days after it (the server's
 * snapshot-window.mts), and for a caregiver only their own; a cancelled or completed one is
 * not among them.
 */
export function nextHandovers(
  tasks: readonly TodayTask[],
  zone: string,
  nameOf: (id: string) => string | undefined,
  now: Date = new Date(),
): { lines: HandoverLine[]; total: number } {
  const list = tasks.filter(open).sort(bySchedule);
  const lines = list.slice(0, NEXT_HANDOVERS).map((t): HandoverLine => {
    const when = whenText(t.scheduledAt, zone, now),
      who = t.assigneeId ? nameOf(t.assigneeId) || 'A member' : 'Not assigned';
    // How far away is said only for today, where it adds something ("in 2 hours").
    const until = !t.isOverdue && when.startsWith('Today') ? timeUntil(t.scheduledAt, +now) : '';
    const detail = [when, until, who].filter(Boolean).join(' · ');
    const base = { id: t.id, title: t.title, detail };
    if (t.isOverdue) return { ...base, status: 'Overdue', tone: 'danger' };
    if (t.assignmentStatus === 'UNASSIGNED')
      return { ...base, status: 'Unassigned', tone: 'warning' };
    if (t.assignmentStatus === 'PENDING_ACCEPTANCE')
      return { ...base, status: 'Waiting for answer', tone: 'info' };
    if (t.executionStatus === 'IN_PROGRESS')
      return { ...base, status: 'In progress', tone: 'progress' };
    return { ...base, status: 'Accepted', tone: 'accepted' };
  });
  return { lines, total: list.length };
}

export type DoseLine = { id: string; time: string; name: string; note: string };
const doseLine = (d: TodayDose, zone: string): DoseLine => ({
  id: d.id,
  time: clockIn(d.scheduledAt, zone),
  name: [d.medicationName, d.dosage].filter(Boolean).join(' '),
  note: d.instructions,
});

/**
 * The scheduled doses of the day that nobody has recorded yet, in time order: the first is the
 * next dose to give, the following ones are listed under it.
 */
export function comingDoses(
  doses: readonly TodayDose[],
  zone: string,
): { next: (DoseLine & { due: string }) | null; later: DoseLine[]; more: number } {
  const waiting = doses
    .filter((d) => d.doseType === 'SCHEDULED' && d.status === 'SCHEDULED' && d.scheduledAt)
    .sort(
      (a, b) =>
        Date.parse(a.scheduledAt ?? '') - Date.parse(b.scheduledAt ?? '') || (a.id < b.id ? -1 : 1),
    );
  const [first, ...rest] = waiting;
  return {
    next: first ? { ...doseLine(first, zone), due: first.scheduledAt ?? '' } : null,
    later: rest.slice(0, COMING_DOSES).map((d) => doseLine(d, zone)),
    more: Math.max(0, rest.length - COMING_DOSES),
  };
}

export type AttentionLine = {
  key: string;
  title: string;
  detail: string;
  /** The words on the line's button. */
  action: string;
  target: TodayTarget;
};

/**
 * What needs somebody today, most pressing first:
 *
 * 1. handovers that are overdue;
 * 2. handovers assigned to this person that they have not accepted or declined;
 * 3. doses of today that nobody marked in time;
 * 4. for administrators and family members, handovers due today or tomorrow with nobody
 *    assigned (they are the ones who can assign);
 * 5. for the administrator, people waiting to join.
 *
 * At most ATTENTION_LIMIT lines are returned; `more` counts what was left out.
 */
export function attention(input: {
  tasks: readonly TodayTask[];
  doses: readonly TodayDose[];
  me: string;
  role: string;
  zone: string;
  waitingRequests: number;
  nameOf: (id: string) => string | undefined;
  now?: Date;
}): { lines: AttentionLine[]; more: number } {
  const now = input.now ?? new Date(),
    { zone } = input;
  const tasks = input.tasks.filter(open).sort(bySchedule);
  const handover = (t: TodayTask, title: string, detail: string): AttentionLine => ({
    key: 'handover:' + t.id,
    title,
    detail,
    action: 'Open handover',
    target: { page: 'Handovers', taskId: t.id },
  });
  const all: AttentionLine[] = [];
  const listed = new Set<string>();
  for (const t of tasks.filter((x) => x.isOverdue)) {
    listed.add(t.id);
    const who = t.assigneeId
      ? 'Assigned to ' + (input.nameOf(t.assigneeId) || 'a member')
      : 'Not assigned';
    all.push(
      handover(
        t,
        t.title + ' is overdue',
        'Was due ' + lowerFirst(whenText(t.scheduledAt, zone, now)) + ' · ' + who,
      ),
    );
  }
  for (const t of tasks) {
    if (listed.has(t.id)) continue;
    if (t.assigneeId !== input.me || t.assignmentStatus !== 'PENDING_ACCEPTANCE') continue;
    listed.add(t.id);
    all.push(
      handover(
        t,
        t.title + ' is waiting for your answer',
        whenText(t.scheduledAt, zone, now) + ' · Accept or decline',
      ),
    );
  }
  const missed = input.doses
    .filter((d) => d.doseType === 'SCHEDULED' && d.status === 'MISSED')
    .sort((a, b) => Date.parse(a.scheduledAt ?? '') - Date.parse(b.scheduledAt ?? ''));
  if (missed.length) {
    const named = missed
      .slice(0, 2)
      .map((d) =>
        [[d.medicationName, d.dosage].filter(Boolean).join(' '), clockIn(d.scheduledAt, zone)]
          .filter(Boolean)
          .join(' · '),
      );
    if (missed.length > 2) named.push('and ' + (missed.length - 2) + ' more');
    all.push({
      key: 'doses',
      title:
        missed.length === 1
          ? '1 dose was not marked in time'
          : missed.length + ' doses were not marked in time',
      detail: named.join(', '),
      action: 'Open Medications',
      target: { page: 'Medications' },
    });
  }
  if (input.role === 'PRIMARY_ADMIN' || input.role === 'FAMILY_MEMBER') {
    const tomorrow = dayNumber(shiftDay(todayIn(zone, now), 1));
    for (const t of tasks) {
      if (listed.has(t.id) || t.assignmentStatus !== 'UNASSIGNED') continue;
      const day = dayNumber(todayIn(zone, new Date(t.scheduledAt)));
      if (day === null || tomorrow === null || day > tomorrow) continue;
      listed.add(t.id);
      all.push(handover(t, t.title + ' has nobody assigned', whenText(t.scheduledAt, zone, now)));
    }
  }
  const waiting = Math.floor(input.waitingRequests);
  if (input.role === 'PRIMARY_ADMIN' && waiting > 0)
    all.push({
      key: 'requests',
      title:
        waiting >= WAITING_CAP
          ? WAITING_CAP + ' or more people are waiting to join'
          : waiting === 1
            ? '1 person is waiting to join'
            : waiting + ' people are waiting to join',
      detail: waiting === 1 ? 'The request needs your answer' : 'The requests need your answer',
      action: 'Open Team',
      target: { page: 'Team' },
    });
  return {
    lines: all.slice(0, ATTENTION_LIMIT),
    more: Math.max(0, all.length - ATTENTION_LIMIT),
  };
}

const lowerFirst = (text: string) =>
  /^(Today|Tomorrow|Yesterday)/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;

/** "12 documents", "1 member": a count with its noun. */
export const counted = (count: number, one: string, many: string): string =>
  count === 1 ? '1 ' + one : Math.max(0, Math.floor(count)) + ' ' + many;
