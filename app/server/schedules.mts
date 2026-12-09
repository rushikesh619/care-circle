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
export async function generateSlots(
  db: Database,
  m: StoredRegimen,
  s: mongoose.ClientSession,
  now = new Date(),
) {
  const end = new Date(+now + 48 * 3600000);
  for (const at of scheduleSlots(m, now, end)) {
    const slotKey = at.toISOString();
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
