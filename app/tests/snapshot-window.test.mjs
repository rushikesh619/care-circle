import assert from 'node:assert/strict';
import test from 'node:test';
import { DateTime } from 'luxon';
import { HANDOVER_DAYS, snapshotWindow } from '../server/snapshot-window.mts';

const zone = 'Asia/Kolkata';
const at = (text, z = zone) => DateTime.fromISO(text, { zone: z });
const iso = (date, z = zone) =>
  DateTime.fromJSDate(date, { zone: z }).toISO({ suppressMilliseconds: true });

test('the window is today for doses, and today with the six days after for handovers', () => {
  assert.equal(HANDOVER_DAYS, 7);
  // Tuesday 29 December 2026, mid-afternoon in the care circle.
  const w = snapshotWindow(at('2026-12-29T15:20:00'));
  assert.equal(iso(w.dayStart), '2026-12-29T00:00:00+05:30');
  assert.equal(iso(w.dayEnd), '2026-12-30T00:00:00+05:30');
  // Tuesday to the end of Monday: the first instant left out is the Tuesday after, 5 January.
  assert.equal(iso(w.handoversBefore), '2027-01-05T00:00:00+05:30');
});

test('the window moves on at the care circle’s midnight, not once a week', () => {
  const lastMinute = snapshotWindow(at('2026-12-29T23:59:00')),
    firstMinute = snapshotWindow(at('2026-12-30T00:00:00'));
  assert.equal(iso(lastMinute.handoversBefore), '2027-01-05T00:00:00+05:30');
  assert.equal(iso(firstMinute.dayStart), '2026-12-30T00:00:00+05:30');
  assert.equal(iso(firstMinute.handoversBefore), '2027-01-06T00:00:00+05:30');
  // Every weekday reaches equally far: a Sunday is no longer the end of what is held.
  for (let day = 0; day < 7; day++) {
    const now = at('2026-12-27T10:00:00').plus({ days: day }),
      w = snapshotWindow(now);
    assert.equal(
      DateTime.fromJSDate(w.handoversBefore, { zone }).diff(now.startOf('day'), 'days').days,
      7,
    );
  }
});

test('the day is the care circle’s, whatever the server’s clock says', () => {
  // 20:00 UTC on the 29th is already the 30th in India.
  const w = snapshotWindow(DateTime.fromISO('2026-12-29T20:00:00Z').setZone(zone));
  assert.equal(iso(w.dayStart), '2026-12-30T00:00:00+05:30');
  assert.equal(w.dayStart.toISOString(), '2026-12-29T18:30:00.000Z');
});

test('a day with a clock change is still one day, and the window ends at a midnight', () => {
  const newYork = 'America/New_York';
  // Clocks go forward on Sunday 14 March 2027 there: that day has 23 hours.
  const w = snapshotWindow(at('2027-03-10T09:00:00', newYork));
  assert.equal(iso(w.dayStart, newYork), '2027-03-10T00:00:00-05:00');
  assert.equal(iso(w.dayEnd, newYork), '2027-03-11T00:00:00-05:00');
  assert.equal(iso(w.handoversBefore, newYork), '2027-03-17T00:00:00-04:00');
  const short = snapshotWindow(at('2027-03-14T12:00:00', newYork));
  assert.equal((+short.dayEnd - +short.dayStart) / 3600000, 23);
});
