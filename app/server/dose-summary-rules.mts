// Seven days of doses, per medicine and per day, for the Week view on Medications (UI/UX step 26).
// Days are calendar days on the care circle's clock, so a day with a clock change is still one
// day. Pure: the route in medications.mts reads the records and passes them in.
import { DateTime } from 'luxon';
import { ensure } from './rules.mts';

/** The view always covers this many days, ending on the day asked for (today by default). */
export const SUMMARY_DAYS = 7;
/** At most this many dose records are read for one summary; beyond it the answer says so. */
export const MAX_SUMMARY_DOSES = 5000;
/** At most this many medicines are listed. */
export const MAX_SUMMARY_MEDICINES = 200;
/** At most this many marks for one medicine on one day (an hourly medicine has 24). */
export const MAX_DAY_MARKS = 48;

export type SummaryWindow = {
  /** Today on the care circle's clock (YYYY-MM-DD). */
  today: string;
  /** The seven days, oldest first (YYYY-MM-DD). */
  dates: string[];
  /** The first instant of the first day and the first instant after the last day. */
  from: Date;
  to: Date;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The seven days ending on `end` (YYYY-MM-DD on the circle's clock), or ending today when `end`
 * is not given. A malformed or impossible date, or a year outside 1900–2100, is refused.
 */
export function summaryWindow(end: unknown, zone: string, now: Date): SummaryWindow {
  const today = DateTime.fromJSDate(now, { zone }).startOf('day');
  let last = today;
  if (end !== undefined) {
    ensure(typeof end === 'string' && DATE.test(end), 400, 'INVALID_REQUEST');
    last = DateTime.fromISO(end, { zone }).startOf('day');
    ensure(last.isValid && last.year >= 1900 && last.year <= 2100, 400, 'INVALID_REQUEST');
  }
  const first = last.minus({ days: SUMMARY_DAYS - 1 });
  const dates = Array.from({ length: SUMMARY_DAYS }, (_, i) => first.plus({ days: i }).toISODate());
  return {
    today: today.toISODate() ?? '',
    dates: dates.map((d) => d ?? ''),
    from: first.toJSDate(),
    to: last.plus({ days: 1 }).toJSDate(),
  };
}

export type SummaryDose = {
  medicationId: string;
  doseType: string;
  status: string;
  /** When it was due (scheduled) or when it was taken (as needed). */
  at: Date;
  medicationName: string;
  dosage: string;
  instructions: string;
};
export type SummaryMedicine = {
  id: string;
  name: string;
  dosage: string;
  instructions: string;
  isActive: boolean;
};
export type Mark = 'TAKEN' | 'SKIPPED' | 'MISSED' | 'SCHEDULED';
type DayCounts = {
  date: string;
  taken: number;
  skipped: number;
  missed: number;
  notYet: number;
  cancelled: number;
  asNeeded: number;
};
type MedicineDay = { date: string; marks: Mark[]; cancelled: number; asNeeded: number };
export type DoseSummaryBody = {
  start: string;
  end: string;
  today: string;
  days: DayCounts[];
  medications: Array<Omit<SummaryMedicine, 'id'> & { medicationId: string; days: MedicineDay[] }>;
  truncated: boolean;
};

const markOf: Record<string, Mark | undefined> = {
  TAKEN: 'TAKEN',
  SKIPPED: 'SKIPPED',
  MISSED: 'MISSED',
  SCHEDULED: 'SCHEDULED',
};
const counted: Record<Mark, 'taken' | 'skipped' | 'missed' | 'notYet'> = {
  TAKEN: 'taken',
  SKIPPED: 'skipped',
  MISSED: 'missed',
  SCHEDULED: 'notYet',
};

/**
 * Groups the doses of the window by medicine and day. Scheduled doses become marks in time
 * order; a cancelled one is only counted; an as-needed dose counts when it was taken. A medicine
 * is listed when it was current during the window (`medicines`) or has a dose in it; one whose
 * record is gone is named from its doses. Medicines are in name order.
 */
export function summarize(
  window: SummaryWindow,
  zone: string,
  doses: SummaryDose[],
  medicines: SummaryMedicine[],
  readAll: boolean,
): DoseSummaryBody {
  const index = new Map(window.dates.map((d, i) => [d, i]));
  const byId = new Map<string, SummaryMedicine & { days: MedicineDay[] }>();
  const blank = (): MedicineDay[] =>
    window.dates.map((date) => ({ date, marks: [], cancelled: 0, asNeeded: 0 }));
  for (const m of medicines) byId.set(m.id, { ...m, days: blank() });
  const totals: DayCounts[] = window.dates.map((date) => ({
    date,
    taken: 0,
    skipped: 0,
    missed: 0,
    notYet: 0,
    cancelled: 0,
    asNeeded: 0,
  }));
  let truncated = !readAll;
  const ordered = [...doses].sort((a, b) => +a.at - +b.at);
  for (const d of ordered) {
    const day = index.get(DateTime.fromJSDate(d.at, { zone }).toISODate() ?? '');
    if (day === undefined) continue;
    let medicine = byId.get(d.medicationId);
    if (!medicine) {
      medicine = {
        id: d.medicationId,
        name: d.medicationName,
        dosage: d.dosage,
        instructions: d.instructions,
        isActive: false,
        days: blank(),
      };
      byId.set(d.medicationId, medicine);
    }
    const cell = medicine.days[day];
    if (d.doseType === 'PRN') {
      if (d.status === 'TAKEN') {
        cell.asNeeded += 1;
        totals[day].asNeeded += 1;
      }
      continue;
    }
    if (d.status === 'CANCELLED') {
      cell.cancelled += 1;
      totals[day].cancelled += 1;
      continue;
    }
    const mark = markOf[d.status];
    if (!mark) continue;
    totals[day][counted[mark]] += 1;
    if (cell.marks.length < MAX_DAY_MARKS) cell.marks.push(mark);
    else truncated = true;
  }
  const listed = [...byId.values()].sort(
    (a, b) => a.name.localeCompare(b.name, 'en') || a.id.localeCompare(b.id),
  );
  if (listed.length > MAX_SUMMARY_MEDICINES) truncated = true;
  return {
    start: window.dates[0],
    end: window.dates[SUMMARY_DAYS - 1],
    today: window.today,
    days: totals,
    // The contract names a medicine's id `medicationId`; the response shaper fills only `id` itself.
    medications: listed
      .slice(0, MAX_SUMMARY_MEDICINES)
      .map(({ id, ...medicine }) => ({ medicationId: id, ...medicine })),
    truncated,
  };
}
