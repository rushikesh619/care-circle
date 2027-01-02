// The Week view on Medications (UI/UX step 26): seven days of doses, one row of day boxes per
// medicine. Wording and arithmetic only; the server works out the days (dose-summary).
import type { DoseSummaryDay, DoseSummaryMedicineDay } from './api-types';
import { shiftDay } from './medication-rules.mts';

export type Mark = DoseSummaryMedicineDay['marks'][number];

/** The marks in the legend, in its order, with their words. */
export const markLegend: readonly { mark: Mark; label: string }[] = [
  { mark: 'TAKEN', label: 'Taken' },
  { mark: 'MISSED', label: 'Missed' },
  { mark: 'SKIPPED', label: 'Skipped' },
  { mark: 'SCHEDULED', label: 'Not yet' },
];
const markWord: Record<Mark, string> = {
  TAKEN: 'taken',
  MISSED: 'missed',
  SKIPPED: 'skipped',
  SCHEDULED: 'not yet marked',
};

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

type Parts = { year: number; month: number; day: number; weekday: number };
function parts(date: string): Parts | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const at = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (at.getUTCMonth() !== +m[2] - 1) return null;
  return { year: +m[1], month: +m[2] - 1, day: +m[3], weekday: at.getUTCDay() };
}

/**
 * The heading of a week: "Last 7 days · 21–27 December" when it ends today; otherwise the dates,
 * "28 November – 4 December", with the years when they differ from this year or from each other.
 */
export function weekTitle(start: string, end: string, today: string): string {
  const a = parts(start),
    b = parts(end),
    now = parts(today);
  if (!a || !b || !now) return start + ' – ' + end;
  const dayMonth = (x: Parts) => x.day + ' ' + MONTHS[x.month];
  let range: string;
  if (a.year !== b.year) range = dayMonth(a) + ' ' + a.year + ' – ' + dayMonth(b) + ' ' + b.year;
  else {
    const year = b.year === now.year ? '' : ' ' + b.year;
    range =
      a.month === b.month
        ? a.day + '–' + dayMonth(b) + year
        : dayMonth(a) + ' – ' + dayMonth(b) + year;
  }
  return end === today ? 'Last 7 days · ' + range : range;
}

/** The end day of the week before (`step` -1) or after (+1). */
export const shiftWeek = (end: string, step: -1 | 1): string => shiftDay(end, step * 7);

/** "Later" stops at the week that ends today: days to come have nothing to show yet. */
export const canGoLater = (end: string, today: string): boolean => end < today;

export type WeekProgress = {
  /** Scheduled doses that were not cancelled. */
  total: number;
  taken: number;
  /** As-needed doses taken. */
  asNeeded: number;
  /** "28 of 33 doses taken · 2 missed · 1 skipped · 2 still to come today". */
  text: string;
};

/** The line under the heading, for the whole circle. */
export function weekProgress(days: readonly DoseSummaryDay[], today: string): WeekProgress {
  const sum = (key: keyof Omit<DoseSummaryDay, 'date'>) => days.reduce((n, d) => n + d[key], 0);
  const taken = sum('taken'),
    missed = sum('missed'),
    skipped = sum('skipped'),
    notYet = sum('notYet'),
    asNeeded = sum('asNeeded'),
    total = taken + missed + skipped + notYet;
  const extras: string[] = [];
  if (missed) extras.push(missed + ' missed');
  if (skipped) extras.push(skipped + ' skipped');
  if (notYet)
    extras.push(
      days.some((d) => d.date === today && d.notYet > 0)
        ? notYet + ' still to come today'
        : notYet + ' not marked yet',
    );
  if (asNeeded) extras.push(asNeeded + ' as needed');
  const head = total
    ? taken + ' of ' + total + (total === 1 ? ' dose taken' : ' doses taken')
    : 'No doses were planned in these seven days';
  return { total, taken, asNeeded, text: [head, ...extras].join(' · ') };
}

/** The two short lines of a day box: "Wed" and "23". */
export function dayBox(date: string): { weekday: string; day: string } {
  const p = parts(date);
  return p
    ? { weekday: WEEKDAYS[p.weekday].slice(0, 3), day: String(p.day) }
    : { weekday: '', day: date };
}

/**
 * What a day box says to a screen reader, and on its button: "Open Wednesday 23 December for
 * Amlodipine: 1 taken, 1 missed".
 */
export function dayDescription(
  medicine: string,
  date: string,
  marks: readonly Mark[],
  asNeeded: number,
): string {
  const p = parts(date);
  const when = p ? WEEKDAYS[p.weekday] + ' ' + p.day + ' ' + MONTHS[p.month] : date;
  const counts = markLegend
    .map(({ mark }) => [mark, marks.filter((m) => m === mark).length] as const)
    .filter(([, n]) => n > 0)
    .map(([mark, n]) => n + ' ' + markWord[mark]);
  if (asNeeded) counts.push(asNeeded + ' as needed');
  return (
    'Open ' + when + ' for ' + medicine + ': ' + (counts.length ? counts.join(', ') : 'no doses')
  );
}
