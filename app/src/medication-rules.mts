// Rules of the Medications screen, kept apart from the page so they can be tested on their own:
// how a day's doses are grouped and counted, what a dose's status reads as, what must be asked
// before a dose is recorded, and how a medicine's schedule is entered and shown.
import { whenProblem } from './date-limits.mts';
import type { DoseAck } from './dose-queue-rules.mts';
import { formatClock } from './time-12h.mts';

export type DayPart = 'early' | 'morning' | 'afternoon' | 'evening' | 'night';
export const dayPartOrder: readonly DayPart[] = [
  'early',
  'morning',
  'afternoon',
  'evening',
  'night',
];
export const dayPartLabels: Record<DayPart, string> = {
  early: 'Early hours',
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  night: 'Night',
};

/** Midnight to 5 AM is "early hours", so a 2 AM dose is listed before the morning ones. */
export function partOfHour(hour: number): DayPart {
  if (hour < 5) return 'early';
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  if (hour < 21) return 'evening';
  return 'night';
}

/** Hour and minute of an instant on the clock of a time zone; null when either is not valid. */
export function zoneTime(iso: string, zone: string): { hour: number; minute: number } | null {
  const at = new Date(iso);
  if (Number.isNaN(+at)) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(at);
    const read = (type: string) => Number(parts.find((p) => p.type === type)?.value);
    const hour = read('hour'),
      minute = read('minute');
    return Number.isInteger(hour) && Number.isInteger(minute) ? { hour, minute } : null;
  } catch {
    return null;
  }
}

/** An instant as "8:05 AM" on the clock of a time zone; empty when it cannot be read. */
export function clockIn(iso: string | null | undefined, zone: string): string {
  const t = iso ? zoneTime(iso, zone) : null;
  return t
    ? formatClock(String(t.hour).padStart(2, '0') + ':' + String(t.minute).padStart(2, '0'))
    : '';
}

type Timed = { scheduledAt?: string | null; actedAt?: string };
/** When a dose is due, or for an as-needed dose when it was taken. */
export const doseInstant = (d: Timed): string | null => d.scheduledAt || d.actedAt || null;

export type DoseGroup<T> = { part: DayPart; label: string; doses: T[] };

/** The day's doses in time order, under the part of the day they fall in. */
export function groupByDayPart<T extends Timed>(doses: readonly T[], zone: string): DoseGroup<T>[] {
  const at = (d: T) => Date.parse(doseInstant(d) ?? '') || 0;
  const groups = new Map<DayPart, T[]>();
  for (const d of [...doses].sort((a, b) => at(a) - at(b))) {
    const instant = doseInstant(d),
      time = instant ? zoneTime(instant, zone) : null,
      // A dose with no readable time goes last instead of being left out.
      part = time ? partOfHour(time.hour) : 'night';
    groups.set(part, [...(groups.get(part) ?? []), d]);
  }
  return dayPartOrder
    .filter((part) => groups.has(part))
    .map((part) => ({ part, label: dayPartLabels[part], doses: groups.get(part) ?? [] }));
}

type Counted = { doseType: string; status: string };
export type DayProgress = {
  /** Scheduled doses of the day that were not cancelled. */
  total: number;
  taken: number;
  skipped: number;
  missed: number;
  /** Scheduled and not yet recorded. */
  open: number;
  /** As-needed doses recorded on the day; not part of the total. */
  asNeeded: number;
  /** "3 of 6 taken", with skipped and missed named when there are any; empty with no doses. */
  text: string;
};

export function dayProgress(doses: readonly Counted[]): DayProgress {
  const scheduled = doses.filter((d) => d.doseType === 'SCHEDULED' && d.status !== 'CANCELLED');
  const count = (status: string) => scheduled.filter((d) => d.status === status).length;
  const total = scheduled.length,
    taken = count('TAKEN'),
    skipped = count('SKIPPED'),
    missed = count('MISSED');
  const extra = [skipped ? skipped + ' skipped' : '', missed ? missed + ' missed' : ''].filter(
    Boolean,
  );
  return {
    total,
    taken,
    skipped,
    missed,
    open: count('SCHEDULED'),
    asNeeded: doses.filter((d) => d.doseType === 'PRN' && d.status === 'TAKEN').length,
    text: total ? [taken + ' of ' + total + ' taken', ...extra].join(' · ') : '',
  };
}

export type DoseTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';
export type DoseState = { label: string; tone: DoseTone; hint?: string };

/**
 * How a dose's status reads. "Missed" keeps its meaning in words: nobody recorded the dose in
 * time, which is not proof that it was not given.
 */
export function doseState(
  d: { status: string; doseType: string; scheduledAt?: string | null },
  now: number,
): DoseState {
  switch (d.status) {
    case 'TAKEN':
      return { label: 'Taken', tone: 'success' };
    case 'SKIPPED':
      return { label: 'Skipped', tone: 'warning' };
    case 'MISSED':
      return {
        label: 'Missed',
        tone: 'danger',
        hint: 'Not marked as taken or skipped in time. This is not proof that the dose was not given.',
      };
    case 'CANCELLED':
      return { label: 'Cancelled', tone: 'neutral' };
    default: {
      const due = d.scheduledAt ? Date.parse(d.scheduledAt) : NaN;
      return Number.isFinite(due) && due <= now
        ? { label: 'Due now', tone: 'info' }
        : { label: 'Upcoming', tone: 'neutral' };
    }
  }
}

/** The scheduled dose to give next: the earliest one nobody has recorded yet. */
export function nextDueId(
  doses: readonly {
    id: string;
    doseType: string;
    status: string;
    scheduledAt?: string | null;
  }[],
): string | null {
  const open = doses
    .filter((d) => d.doseType === 'SCHEDULED' && d.status === 'SCHEDULED' && d.scheduledAt)
    .sort((a, b) => Date.parse(a.scheduledAt ?? '') - Date.parse(b.scheduledAt ?? ''));
  return open[0]?.id ?? null;
}

const dayPattern = /^(\d{4})-(\d{2})-(\d{2})$/;
const utcDay = (day: string): number | null => {
  const m = dayPattern.exec(day);
  if (!m) return null;
  const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // 2026-02-31 would silently become a day in March.
  return new Date(at).toISOString().slice(0, 10) === day ? at : null;
};

/** Today's date ("YYYY-MM-DD") in a time zone. */
export function todayIn(zone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** The date `days` after (or before) a "YYYY-MM-DD" date; the date itself when it is not valid. */
export function shiftDay(day: string, days: number): string {
  const at = utcDay(day);
  return at === null ? day : new Date(at + days * 86400000).toISOString().slice(0, 10);
}

/** "Fri, 25 Dec 2026" for a "YYYY-MM-DD" date; the text itself when it is not a date. */
export function longDay(day: string): string {
  const at = utcDay(day);
  return at === null
    ? day
    : new Intl.DateTimeFormat('en-GB', {
        timeZone: 'UTC',
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }).format(at);
}

/** "Today", "Yesterday" or "Tomorrow" when the date is one of those, otherwise the long date. */
export function dayTitle(day: string, today: string): string {
  if (day === today) return 'Today';
  if (day === shiftDay(today, -1)) return 'Yesterday';
  if (day === shiftDay(today, 1)) return 'Tomorrow';
  return longDay(day);
}

export type RecordingNeeds = {
  /** A skipped dose needs a reason. */
  skipReason: boolean;
  /** A dose already marked missed needs a reason for the late entry. */
  lateReason: boolean;
  /** Another member said they would give this dose: their id, or null. */
  claimedBy: string | null;
};

/** What has to be asked before this dose is recorded as taken or skipped. */
export function recordingNeeds(
  d: { status: string; claim?: { userId: string; expiresAt: string } | null },
  next: 'TAKEN' | 'SKIPPED',
  me: string,
  now: number,
): RecordingNeeds {
  const claim = d.claim && Date.parse(d.claim.expiresAt) > now ? d.claim : null;
  return {
    skipReason: next === 'SKIPPED',
    lateReason: d.status === 'MISSED',
    claimedBy: claim && claim.userId !== me ? claim.userId : null,
  };
}

export type RecordingInput = {
  skipReason: string;
  lateReason: string;
  claimAcknowledged: boolean;
};

/** The first thing still missing, in words; empty when the dose can be recorded. */
export function recordingProblem(needs: RecordingNeeds, input: RecordingInput): string {
  if (needs.skipReason && !input.skipReason.trim()) return 'Give the reason the dose was skipped.';
  if (needs.lateReason && !input.lateReason.trim())
    return 'Give the reason this is being recorded late.';
  if (needs.claimedBy && !input.claimAcknowledged)
    return 'Confirm that this already happened although another member said they would give it.';
  return '';
}

/** The request for a dose recorded as taken or skipped. Call only when nothing is missing. */
export function buildAck(
  next: 'TAKEN' | 'SKIPPED',
  needs: RecordingNeeds,
  input: RecordingInput,
  actedAt: string,
): DoseAck {
  return {
    status: next,
    actedAt,
    ...(needs.skipReason ? { skipReason: input.skipReason.trim() } : {}),
    ...(needs.lateReason ? { lateReason: input.lateReason.trim() } : {}),
    ...(needs.claimedBy ? { claimConflictAcknowledged: true as const } : {}),
  };
}

export type Frequency = 'FIXED_TIMES' | 'INTERVAL_HOURS' | 'PRN';
export const frequencyLabels: Record<Frequency, string> = {
  FIXED_TIMES: 'At set times',
  INTERVAL_HOURS: 'Every few hours',
  PRN: 'As needed',
};
export const parseFrequency = (v: string): Frequency =>
  v === 'INTERVAL_HOURS' || v === 'PRN' ? v : 'FIXED_TIMES';

/** One-press times for the common morning, afternoon and night pattern; each can be changed. */
export const timePresets: readonly { label: string; time: string }[] = [
  { label: 'Morning', time: '08:00' },
  { label: 'Afternoon', time: '14:00' },
  { label: 'Night', time: '21:00' },
];
export const MAX_TIMES = 24;
const clock = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The times with one more, in clock order and without repeats; unchanged if it cannot be added. */
export function addTime(times: readonly string[], time: string): string[] {
  if (!clock.test(time) || times.includes(time) || times.length >= MAX_TIMES) return [...times];
  return [...times, time].sort();
}
export const removeTime = (times: readonly string[], time: string): string[] =>
  times.filter((t) => t !== time);

/** A 12-hour choice (hour 1 to 12, minute, AM or PM) as 24-hour "HH:mm". */
export function clockFromParts(hour: number, minute: number, period: 'AM' | 'PM'): string {
  const h = (hour % 12) + (period === 'PM' ? 12 : 0);
  return String(h).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
}

const hoursText = (n: number) => (n === 1 ? '1 hour' : n + ' hours');

type Scheduled =
  | { frequencyType: 'FIXED_TIMES'; fixedTimes: readonly string[] }
  | { frequencyType: 'INTERVAL_HOURS'; intervalHours: number }
  | { frequencyType: 'PRN'; minIntervalHours: number };

/** A medicine's schedule in a few words; set times are listed by the caller as chips. */
export function scheduleText(m: Scheduled): string {
  switch (m.frequencyType) {
    case 'FIXED_TIMES':
      return m.fixedTimes.map(formatClock).join(' · ');
    case 'INTERVAL_HOURS':
      return m.intervalHours === 1 ? 'Every hour' : 'Every ' + m.intervalHours + ' hours';
    default:
      return 'As needed · recorded gap between doses: ' + hoursText(m.minIntervalHours);
  }
}

export type MedicineFields = {
  name: string;
  dosage: string;
  instructions: string;
  source: string;
  frequency: Frequency;
  times: readonly string[];
  hours: number;
  /** Local "YYYY-MM-DDTHH:mm" values, as the date and time fields give them. */
  start: string;
  end: string;
  /** The clock to check the end against, and the end the medicine already had (if any). */
  now?: Date;
  keptEnd?: string;
};
type TextField = 'name' | 'dosage' | 'instructions' | 'source';
type ScheduleField = 'times' | 'hours' | 'start' | 'end';
export type MedicineErrors = Partial<Record<TextField | ScheduleField, string>>;

const within = (text: string, max: number) => {
  const length = text.trim().length;
  return length >= 1 && length <= max;
};

/** What is wrong with a medicine form, by field; empty when it can be sent. */
export function medicineErrors(f: MedicineFields): MedicineErrors {
  const errors: MedicineErrors = {};
  if (!within(f.name, 200)) errors.name = 'Enter the medicine name (up to 200 characters).';
  if (!within(f.dosage, 200))
    errors.dosage = 'Enter the dose as written on the prescription (up to 200 characters).';
  if (!within(f.instructions, 2000))
    errors.instructions = 'Enter the instructions (up to 2,000 characters).';
  if (!within(f.source, 500)) errors.source = 'Enter who prescribed it (up to 500 characters).';
  if (f.frequency === 'FIXED_TIMES') {
    if (!f.times.length) errors.times = 'Add at least one time.';
    else if (
      f.times.length > MAX_TIMES ||
      new Set(f.times).size !== f.times.length ||
      !f.times.every((t) => clock.test(t))
    )
      errors.times = 'Use up to 24 different times.';
  } else if (!Number.isInteger(f.hours) || f.hours < 1 || f.hours > 168)
    errors.hours = 'Enter a whole number of hours from 1 to 168.';
  const start = Date.parse(f.start),
    end = Date.parse(f.end);
  if (!f.start || Number.isNaN(start)) errors.start = 'Choose the start date and time.';
  if (f.end && Number.isNaN(end)) errors.end = 'Choose a full end date and time, or clear it.';
  else if (f.end && !Number.isNaN(start) && end <= start)
    errors.end = 'The end must be after the start.';
  // The start may be in the past (a medicine already being taken) or in the future; only a
  // slipped year is caught. A new or changed end is a plan, so it must not have passed: a
  // medicine is ended today with "Stop medicine", not by back-dating its end.
  if (!errors.start && f.now) {
    const odd = whenProblem('any', f.start, f.now);
    if (odd) errors.start = odd;
  }
  if (!errors.end && f.end && f.now) {
    const late = whenProblem('todayOrFuture', f.end, f.now, f.keptEnd);
    if (late) errors.end = late;
  }
  return errors;
}
