// What a workspace snapshot reaches in time. It is worked out on the care circle's clock every
// time a snapshot is read, so it moves on by itself at the circle's midnight: no job keeps it.
import type { DateTime } from 'luxon';

/** Open handovers are held for this many calendar days, today included: today and the six after. */
export const HANDOVER_DAYS = 7;

export type SnapshotWindow = {
  /** Today on the care circle's clock: the day whose doses the snapshot holds. */
  dayStart: Date;
  /** The first instant of tomorrow; doses from here on are not held. */
  dayEnd: Date;
  /**
   * The first instant the handovers do not reach: the start of the seventh day after today.
   * Earlier open handovers are all held, however far back, so an overdue one is never lost.
   */
  handoversBefore: Date;
};

/**
 * The window for a moment on the care circle's clock (`local` carries the circle's time zone).
 * Days are calendar days there, so a day with a clock change is still one day.
 */
export function snapshotWindow(local: DateTime): SnapshotWindow {
  const day = local.startOf('day');
  return {
    dayStart: day.toJSDate(),
    dayEnd: day.plus({ days: 1 }).toJSDate(),
    handoversBefore: day.plus({ days: HANDOVER_DAYS }).toJSDate(),
  };
}
