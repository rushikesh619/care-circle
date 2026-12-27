import type mongoose from 'mongoose';
import type { Database } from './db.mts';
import type { DateValue } from './domain-types.mts';
import { DateTime } from 'luxon';
import { ensure } from './rules.mts';
type ScheduleBase = {
  startAt: DateValue;
  endAt?: DateValue | null;
  isActive: boolean;
  timezone: string;
};
export type Schedule = ScheduleBase &
  (
    | { frequencyType: 'PRN' }
    | { frequencyType: 'INTERVAL_HOURS'; intervalHours: number }
    | { frequencyType: 'FIXED_TIMES'; fixedTimes: string[] }
  );
export type StoredRegimen = Schedule & {
  _id: mongoose.Types.ObjectId;
  groupId: mongoose.Types.ObjectId;
  scheduleVersion: number;
  name: string;
  dosage: string;
  instructions: string;
};
export function scheduleSlots(m: Schedule, from: Date, to: Date) {
  const lo = Math.max(+from, +new Date(m.startAt)),
    hi = Math.min(+to, m.endAt ? +new Date(m.endAt) : Infinity),
    out = new Set<number>();
  if (!m.isActive || m.frequencyType === 'PRN' || lo >= hi) return [];
  if (m.frequencyType === 'INTERVAL_HOURS') {
    const anchor = +new Date(m.startAt),
      step = m.intervalHours * 3600000;
    ensure(Number.isFinite(step) && step >= 3600000, 422, 'VALIDATION_FAILED');
    for (let n = anchor + Math.max(0, Math.ceil((lo - anchor) / step)) * step; n < hi; n += step)
      out.add(n);
  } else if (m.frequencyType === 'FIXED_TIMES') {
    let d = DateTime.fromMillis(lo, { zone: m.timezone }).startOf('day');
    ensure(d.isValid, 422, 'VALIDATION_FAILED');
    while (d.toMillis() < hi) {
      for (const value of m.fixedTimes) {
        const [hour, minute] = value.split(':').map(Number);
        let slot = DateTime.fromObject(
          { year: d.year, month: d.month, day: d.day, hour, minute },
          { zone: m.timezone },
        );
        // On a DST gap choose the first representable wall minute, not a shifted prescription interval.
        if (slot.hour !== hour || slot.minute !== minute) {
          const target = hour * 60 + minute;
          let probe = slot;
          for (let n = 0; n < 180; n++) {
            const prev = probe.minus({ minutes: 1 });
            if (prev.day !== d.day || prev.hour * 60 + prev.minute < target) break;
            probe = prev;
          }
          slot = probe;
        }
        const options = slot.getPossibleOffsets();
        const instant = Math.min(...options.map((x) => x.toMillis()));
        if (instant >= lo && instant < hi) out.add(instant);
      }
      d = d.plus({ days: 1 }).startOf('day');
    }
  }
  return [...out].sort((a, b) => a - b).map((n) => new Date(n));
}
/** Doses are created this far ahead (owner decision, 27 Dec 2026); later days show planned doses. */
export const slotHorizonMs = 168 * 3600000;
/** The worker tops a medicine up once less than this much is left, so about every six hours. */
export const slotRefillMs = slotHorizonMs - 6 * 3600000;

/** The doses of a period that are not created yet, worked out from the medicine's schedule. */
export function plannedSlots(
  m: Schedule & { generationThrough?: unknown },
  from: Date,
  to: Date,
  now: Date,
) {
  const created = m.generationThrough instanceof Date ? +m.generationThrough : 0;
  return scheduleSlots(m, new Date(Math.max(+from, +now, created)), to);
}

type DoseText = { medicationName: string; dosage: string; instructions: string };
export type OpenDose<T> = DoseText & { _id: T; scheduledAt: Date };
export type DoseChanges<D> = {
  /** Same time, new name, dose or instructions. */
  retext: D[];
  move: { dose: D; to: Date }[];
  cancel: D[];
};
/**
 * What an edited medicine changes in the doses nobody has recorded yet (status SCHEDULED).
 * A dose whose time is still on the schedule stays as it is, or gets the new wording. One whose
 * time is gone moves to the nearest free new time of the same day. A future dose with no new
 * time that day is cancelled; one already due stays, because it is still waiting for a record.
 */
export function doseChanges<D extends OpenDose<unknown>>(
  open: readonly D[],
  m: Schedule & { name: string; dosage: string; instructions: string },
  now: Date,
  /** Slot keys of doses already recorded: their times are not free. */
  recorded: ReadonlySet<string>,
): DoseChanges<D> {
  const onSchedule = (at: Date) => scheduleSlots(m, at, new Date(+at + 1)).length > 0,
    day = (at: Date) => DateTime.fromJSDate(at, { zone: m.timezone }).toISODate(),
    kept = open.filter((d) => onSchedule(d.scheduledAt)),
    held = new Set([...recorded, ...kept.map((d) => d.scheduledAt.toISOString())]),
    free = scheduleSlots(m, now, new Date(+now + slotHorizonMs)).filter(
      (at) => !held.has(at.toISOString()),
    ),
    displaced = open.filter((d) => !kept.includes(d));
  const pairs = displaced
    .flatMap((dose) =>
      free.filter((to) => day(to) === day(dose.scheduledAt)).map((to) => ({ dose, to })),
    )
    .sort(
      (a, b) =>
        Math.abs(+a.to - +a.dose.scheduledAt) - Math.abs(+b.to - +b.dose.scheduledAt) ||
        +a.dose.scheduledAt - +b.dose.scheduledAt ||
        +a.to - +b.to,
    );
  const move: { dose: D; to: Date }[] = [],
    moved = new Set<D>(),
    used = new Set<number>();
  for (const pair of pairs) {
    if (moved.has(pair.dose) || used.has(+pair.to)) continue;
    moved.add(pair.dose);
    used.add(+pair.to);
    move.push(pair);
  }
  const cancel = displaced.filter((d) => !moved.has(d) && +d.scheduledAt >= +now),
    retext = open.filter(
      (d) =>
        !moved.has(d) &&
        !cancel.includes(d) &&
        (d.medicationName !== m.name || d.dosage !== m.dosage || d.instructions !== m.instructions),
    );
  return { retext, move, cancel };
}
export async function generateSlots(
  db: Database,
  m: StoredRegimen,
  s: mongoose.ClientSession,
  now = new Date(),
) {
  const end = new Date(+now + slotHorizonMs);
  const existing = await db
    .collection<{ slotKey: string }>('medication_logs')
    .find(
      {
        medicationId: m._id,
        doseType: 'SCHEDULED',
        activeSlot: true,
        scheduledAt: { $gte: now, $lt: end },
      },
      { session: s, projection: { slotKey: 1 } },
    )
    .toArray();
  const created = new Set(existing.map((d) => d.slotKey));
  for (const at of scheduleSlots(m, now, end)) {
    const slotKey = at.toISOString();
    if (created.has(slotKey)) continue;
    await db.collection('medication_logs').updateOne(
      { medicationId: m._id, slotKey, doseType: 'SCHEDULED', activeSlot: true },
      {
        $setOnInsert: {
          groupId: m.groupId,
          medicationId: m._id,
          scheduleVersion: m.scheduleVersion,
          doseType: 'SCHEDULED',
          activeSlot: true,
          slotKey,
          scheduledAt: at,
          status: 'SCHEDULED',
          reminderState: 'PENDING',
          medicationName: m.name,
          dosage: m.dosage,
          instructions: m.instructions,
          version: 1,
          createdAt: now,
          updatedAt: now,
        },
      },
      { session: s, upsert: true },
    );
  }
  await db
    .collection('medications')
    .updateOne(
      { _id: m._id, scheduleVersion: m.scheduleVersion },
      { $set: { generationThrough: end } },
      { session: s },
    );
}
