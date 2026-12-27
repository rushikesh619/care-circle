import test from 'node:test';
import assert from 'node:assert/strict';
import { doseChanges, plannedSlots, scheduleSlots } from '../server/schedules.mjs';
const m = {
  isActive: true,
  frequencyType: 'FIXED_TIMES',
  fixedTimes: ['08:00', '20:00'],
  timezone: 'Asia/Kolkata',
  startAt: new Date('2026-12-01T00:00:00Z'),
};
test('fixed times use group timezone and exclusive end', () => {
  assert.deepEqual(
    scheduleSlots(m, new Date('2026-12-09T00:00:00Z'), new Date('2026-12-10T00:00:00Z')).map((d) =>
      d.toISOString(),
    ),
    ['2026-12-09T02:30:00.000Z', '2026-12-09T14:30:00.000Z'],
  );
});
test('interval anchored to original UTC start; PRN generates none', () => {
  const i = { ...m, frequencyType: 'INTERVAL_HOURS', intervalHours: 6 };
  assert.deepEqual(
    scheduleSlots(i, new Date('2026-12-09T01:00:00Z'), new Date('2026-12-09T12:00:00Z')).map((d) =>
      d.toISOString(),
    ),
    ['2026-12-09T06:00:00.000Z'],
  );
  assert.deepEqual(
    scheduleSlots({ ...m, frequencyType: 'PRN' }, new Date(), new Date(Date.now() + 86400000)),
    [],
  );
});
test('DST gap advances to first valid minute, overlap once', () => {
  const x = {
    ...m,
    timezone: 'America/New_York',
    startAt: new Date('2026-01-01'),
    fixedTimes: ['02:30'],
  };
  assert.deepEqual(
    scheduleSlots(x, new Date('2026-03-08T00:00:00Z'), new Date('2026-03-09T00:00:00Z')).map((d) =>
      d.toISOString(),
    ),
    ['2026-03-08T07:00:00.000Z'],
  );
  assert.deepEqual(
    scheduleSlots(
      { ...x, fixedTimes: ['01:30'] },
      new Date('2026-11-01T00:00:00Z'),
      new Date('2026-11-02T00:00:00Z'),
    ).map((d) => d.toISOString()),
    ['2026-11-01T05:30:00.000Z'],
  );
});

// An edit and the doses still Scheduled. The clock is 9 AM on 9 December in Kolkata.
const now = new Date('2026-12-09T03:30:00Z');
const ist = (day, clock) => new Date('2026-12-' + day + 'T' + clock + ':00+05:30');
const med = { ...m, name: 'Tablet', dosage: '20 mg', instructions: 'After food' };
const dose = (day, clock) => ({
  _id: day + ' ' + clock,
  scheduledAt: ist(day, clock),
  medicationName: 'Tablet',
  dosage: '20 mg',
  instructions: 'After food',
});
function changes(open, edited, recorded = []) {
  const r = doseChanges(open, { ...med, ...edited }, now, new Set(recorded));
  return {
    retext: r.retext.map((d) => d._id),
    move: r.move.map((x) => [x.dose._id, x.to.toISOString()]),
    cancel: r.cancel.map((d) => d._id),
  };
}
const nothing = { retext: [], move: [], cancel: [] };
test('an edit that does not concern the doses leaves them alone', () => {
  const open = [dose('09', '20:00'), dose('10', '08:00'), dose('10', '20:00')];
  assert.deepEqual(changes(open, { source: 'Another clinician' }), nothing);
  // Another time added: the doses there are stay; the new ones are created separately.
  assert.deepEqual(changes(open, { fixedTimes: ['08:00', '14:00', '20:00'] }), nothing);
});
test('new wording updates the scheduled doses in place', () => {
  const open = [dose('09', '08:30'), dose('09', '20:00')];
  assert.deepEqual(changes(open, { fixedTimes: ['08:30', '20:00'], dosage: '40 mg' }), {
    ...nothing,
    retext: ['09 08:30', '09 20:00'],
  });
});
test('a new time moves each dose to the nearest new time of its day', () => {
  const open = [dose('09', '20:00'), dose('10', '08:00'), dose('10', '20:00')];
  assert.deepEqual(changes(open, { fixedTimes: ['09:00', '21:00'] }).move.sort(), [
    ['09 20:00', ist('09', '21:00').toISOString()],
    ['10 08:00', ist('10', '09:00').toISOString()],
    ['10 20:00', ist('10', '21:00').toISOString()],
  ]);
  assert.deepEqual(changes(open, { fixedTimes: ['09:00', '21:00'] }).cancel, []);
});
test('only a dose with no time left is cancelled; one already due waits for its record', () => {
  const open = [dose('09', '08:00'), dose('09', '20:00'), dose('10', '08:00')];
  assert.deepEqual(changes(open, { fixedTimes: ['08:00'] }), { ...nothing, cancel: ['09 20:00'] });
  assert.deepEqual(changes(open, { frequencyType: 'PRN' }), {
    ...nothing,
    cancel: ['09 20:00', '10 08:00'],
  });
});
test('a dose never moves onto the time of a dose already recorded', () => {
  const at = ist('09', '21:00').toISOString();
  assert.deepEqual(changes([dose('09', '20:00')], { fixedTimes: ['21:00'] }, [at]), {
    ...nothing,
    cancel: ['09 20:00'],
  });
});
test('planned doses begin where the created ones end', () => {
  const day = (d) => [ist(d, '00:00'), new Date(+ist(d, '00:00') + 86400000)],
    planned = (d, patch = {}) =>
      plannedSlots({ ...med, generationThrough: ist('16', '09:00'), ...patch }, ...day(d), now).map(
        (x) => x.toISOString(),
      );
  assert.deepEqual(planned('15'), []);
  assert.deepEqual(planned('16'), [ist('16', '20:00').toISOString()]);
  assert.equal(planned('25').length, 2);
  assert.deepEqual(planned('25', { isActive: false }), []);
  assert.deepEqual(planned('25', { endAt: ist('20', '00:00') }), []);
  // Never a past dose, also when nothing was created yet.
  assert.deepEqual(planned('08', { generationThrough: undefined }), []);
});
