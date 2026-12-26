import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addTime,
  buildAck,
  clockFromParts,
  clockIn,
  dayProgress,
  dayTitle,
  doseState,
  groupByDayPart,
  longDay,
  medicineErrors,
  nextDueId,
  parseFrequency,
  partOfHour,
  recordingNeeds,
  recordingProblem,
  removeTime,
  scheduleText,
  shiftDay,
  timePresets,
  todayIn,
  zoneTime,
} from '../src/medication-rules.mts';

const zone = 'Asia/Kolkata';
const dose = (patch = {}) => ({
  id: 'd1',
  doseType: 'SCHEDULED',
  status: 'SCHEDULED',
  // 08:00 in India.
  scheduledAt: '2026-12-25T02:30:00Z',
  ...patch,
});

test('partOfHour: midnight to 5 AM comes before the morning', () => {
  assert.equal(partOfHour(0), 'early');
  assert.equal(partOfHour(4), 'early');
  assert.equal(partOfHour(5), 'morning');
  assert.equal(partOfHour(11), 'morning');
  assert.equal(partOfHour(12), 'afternoon');
  assert.equal(partOfHour(16), 'afternoon');
  assert.equal(partOfHour(17), 'evening');
  assert.equal(partOfHour(20), 'evening');
  assert.equal(partOfHour(21), 'night');
  assert.equal(partOfHour(23), 'night');
});

test('zoneTime and clockIn read an instant on the circle clock, not the device clock', () => {
  assert.deepEqual(zoneTime('2026-12-25T02:30:00Z', zone), { hour: 8, minute: 0 });
  assert.deepEqual(zoneTime('2026-12-25T18:35:00Z', zone), { hour: 0, minute: 5 });
  assert.equal(clockIn('2026-12-25T02:30:00Z', zone), '8:00 AM');
  assert.equal(clockIn('2026-12-25T15:35:00Z', zone), '9:05 PM');
  assert.equal(clockIn('2026-12-25T18:35:00Z', zone), '12:05 AM');
  assert.equal(clockIn('2026-12-25T02:30:00Z', 'America/New_York'), '9:30 PM');
});

test('zoneTime and clockIn: an unreadable instant or zone gives nothing instead of throwing', () => {
  assert.equal(zoneTime('not a date', zone), null);
  assert.equal(zoneTime('2026-12-25T02:30:00Z', 'Nowhere/Invalid'), null);
  assert.equal(clockIn('not a date', zone), '');
  assert.equal(clockIn(null, zone), '');
  assert.equal(clockIn(undefined, zone), '');
});

test('groupByDayPart: time order, parts in day order, empty parts left out', () => {
  const groups = groupByDayPart(
    [
      dose({ id: 'night', scheduledAt: '2026-12-25T16:00:00Z' }), // 9:30 PM
      dose({ id: 'morning-late', scheduledAt: '2026-12-25T04:30:00Z' }), // 10:00 AM
      dose({ id: 'early', scheduledAt: '2026-12-24T20:30:00Z' }), // 2:00 AM
      dose({ id: 'morning', scheduledAt: '2026-12-25T02:30:00Z' }), // 8:00 AM
    ],
    zone,
  );
  assert.deepEqual(
    groups.map((g) => [g.part, g.label, g.doses.map((d) => d.id)]),
    [
      ['early', 'Early hours', ['early']],
      ['morning', 'Morning', ['morning', 'morning-late']],
      ['night', 'Night', ['night']],
    ],
  );
});

test('groupByDayPart: an as-needed dose is placed by when it was taken; no time goes last', () => {
  const groups = groupByDayPart(
    [
      { id: 'timeless', doseType: 'PRN', status: 'TAKEN' },
      { id: 'prn', doseType: 'PRN', status: 'TAKEN', actedAt: '2026-12-25T08:30:00Z' }, // 2 PM
    ],
    zone,
  );
  assert.deepEqual(
    groups.map((g) => [g.part, g.doses.map((d) => d.id)]),
    [
      ['afternoon', ['prn']],
      ['night', ['timeless']],
    ],
  );
  assert.deepEqual(groupByDayPart([], zone), []);
});

test('dayProgress counts scheduled doses; cancelled and as-needed are not part of the total', () => {
  const p = dayProgress([
    dose({ status: 'TAKEN' }),
    dose({ status: 'TAKEN' }),
    dose({ status: 'SKIPPED' }),
    dose({ status: 'MISSED' }),
    dose(),
    dose({ status: 'CANCELLED' }),
    dose({ doseType: 'PRN', status: 'TAKEN' }),
  ]);
  assert.deepEqual(
    { ...p },
    {
      total: 5,
      taken: 2,
      skipped: 1,
      missed: 1,
      open: 1,
      asNeeded: 1,
      text: '2 of 5 taken · 1 skipped · 1 missed',
    },
  );
  assert.equal(dayProgress([dose({ status: 'TAKEN' }), dose()]).text, '1 of 2 taken');
  assert.equal(dayProgress([]).text, '');
  assert.equal(dayProgress([dose({ doseType: 'PRN', status: 'TAKEN' })]).text, '');
});

test('doseState: every status has its own words and tone', () => {
  const now = Date.parse('2026-12-25T03:00:00Z');
  assert.deepEqual(doseState(dose({ status: 'TAKEN' }), now), { label: 'Taken', tone: 'success' });
  assert.deepEqual(doseState(dose({ status: 'SKIPPED' }), now), {
    label: 'Skipped',
    tone: 'warning',
  });
  assert.deepEqual(doseState(dose({ status: 'CANCELLED' }), now), {
    label: 'Cancelled',
    tone: 'neutral',
  });
  assert.deepEqual(doseState(dose(), now), { label: 'Due now', tone: 'info' });
  assert.deepEqual(doseState(dose({ scheduledAt: '2026-12-25T09:00:00Z' }), now), {
    label: 'Upcoming',
    tone: 'neutral',
  });
  assert.deepEqual(doseState(dose({ scheduledAt: null }), now), {
    label: 'Upcoming',
    tone: 'neutral',
  });
});

test('doseState: Missed says it is not proof the dose was not given', () => {
  const state = doseState(dose({ status: 'MISSED' }), Date.now());
  assert.equal(state.label, 'Missed');
  assert.equal(state.tone, 'danger');
  assert.match(state.hint, /not proof that the dose was not given/);
});

test('nextDueId: the earliest scheduled dose nobody has recorded', () => {
  assert.equal(
    nextDueId([
      dose({ id: 'done', status: 'TAKEN', scheduledAt: '2026-12-25T01:00:00Z' }),
      dose({ id: 'missed', status: 'MISSED', scheduledAt: '2026-12-25T02:00:00Z' }),
      dose({ id: 'later', scheduledAt: '2026-12-25T09:00:00Z' }),
      dose({ id: 'next', scheduledAt: '2026-12-25T04:00:00Z' }),
      { id: 'prn', doseType: 'PRN', status: 'TAKEN', actedAt: '2026-12-25T00:00:00Z' },
    ]),
    'next',
  );
  assert.equal(nextDueId([dose({ status: 'TAKEN' })]), null);
  assert.equal(nextDueId([]), null);
});

test('todayIn gives the date in the circle time zone', () => {
  const late = new Date('2026-12-25T20:00:00Z'); // 26 Dec, 1:30 AM in India
  assert.equal(todayIn(zone, late), '2026-12-26');
  assert.equal(todayIn('America/New_York', late), '2026-12-25');
});

test('shiftDay moves across months and years and leaves a non-date alone', () => {
  assert.equal(shiftDay('2026-12-25', 1), '2026-12-26');
  assert.equal(shiftDay('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftDay('2027-01-01', -1), '2026-12-31');
  assert.equal(shiftDay('2028-02-28', 1), '2028-02-29');
  assert.equal(shiftDay('2026-03-01', -1), '2026-02-28');
  assert.equal(shiftDay('2026-12-25', 0), '2026-12-25');
  assert.equal(shiftDay('2026-02-31', 1), '2026-02-31');
  assert.equal(shiftDay('yesterday', 1), 'yesterday');
});

test('longDay and dayTitle name the day', () => {
  assert.equal(longDay('2026-12-25'), 'Fri, 25 Dec 2026');
  assert.equal(longDay('nonsense'), 'nonsense');
  assert.equal(dayTitle('2026-12-25', '2026-12-25'), 'Today');
  assert.equal(dayTitle('2026-12-24', '2026-12-25'), 'Yesterday');
  assert.equal(dayTitle('2026-12-26', '2026-12-25'), 'Tomorrow');
  assert.equal(dayTitle('2026-12-20', '2026-12-25'), 'Sun, 20 Dec 2026');
  assert.equal(dayTitle('2027-01-01', '2026-12-31'), 'Tomorrow');
});

test('recordingNeeds: a skip needs a reason, a missed dose a late reason', () => {
  const now = Date.parse('2026-12-25T03:00:00Z');
  assert.deepEqual(recordingNeeds(dose(), 'TAKEN', 'me', now), {
    skipReason: false,
    lateReason: false,
    claimedBy: null,
  });
  assert.deepEqual(recordingNeeds(dose(), 'SKIPPED', 'me', now), {
    skipReason: true,
    lateReason: false,
    claimedBy: null,
  });
  assert.deepEqual(recordingNeeds(dose({ status: 'MISSED' }), 'SKIPPED', 'me', now), {
    skipReason: true,
    lateReason: true,
    claimedBy: null,
  });
});

test('recordingNeeds: only another member, and only while their word still stands', () => {
  const now = Date.parse('2026-12-25T03:00:00Z'),
    live = '2026-12-25T03:04:00Z',
    over = '2026-12-25T02:59:00Z';
  const claimed = (userId, expiresAt) => dose({ claim: { userId, expiresAt } });
  assert.equal(recordingNeeds(claimed('asha', live), 'TAKEN', 'me', now).claimedBy, 'asha');
  assert.equal(recordingNeeds(claimed('me', live), 'TAKEN', 'me', now).claimedBy, null);
  assert.equal(recordingNeeds(claimed('asha', over), 'TAKEN', 'me', now).claimedBy, null);
  assert.equal(recordingNeeds(dose({ claim: null }), 'TAKEN', 'me', now).claimedBy, null);
});

test('recordingProblem names the first thing missing; spaces are not a reason', () => {
  const needs = { skipReason: true, lateReason: true, claimedBy: 'asha' },
    input = { skipReason: '', lateReason: '', claimAcknowledged: false };
  assert.match(recordingProblem(needs, input), /reason the dose was skipped/);
  assert.match(recordingProblem(needs, { ...input, skipReason: '   ' }), /skipped/);
  assert.match(recordingProblem(needs, { ...input, skipReason: 'Felt unwell' }), /recorded late/);
  assert.match(
    recordingProblem(needs, { ...input, skipReason: 'Felt unwell', lateReason: 'Forgot' }),
    /already happened/,
  );
  assert.equal(
    recordingProblem(needs, {
      skipReason: 'Felt unwell',
      lateReason: 'Forgot',
      claimAcknowledged: true,
    }),
    '',
  );
  assert.equal(
    recordingProblem({ skipReason: false, lateReason: false, claimedBy: null }, input),
    '',
  );
});

test('buildAck sends only what was asked, trimmed', () => {
  const at = '2026-12-25T03:00:00.000Z',
    input = { skipReason: '  Felt unwell ', lateReason: ' Forgot ', claimAcknowledged: true };
  assert.deepEqual(
    buildAck('TAKEN', { skipReason: false, lateReason: false, claimedBy: null }, input, at),
    { status: 'TAKEN', actedAt: at },
  );
  assert.deepEqual(
    buildAck('SKIPPED', { skipReason: true, lateReason: true, claimedBy: 'asha' }, input, at),
    {
      status: 'SKIPPED',
      actedAt: at,
      skipReason: 'Felt unwell',
      lateReason: 'Forgot',
      claimConflictAcknowledged: true,
    },
  );
});

test('addTime keeps clock order, refuses repeats, bad values and a twenty-fifth time', () => {
  assert.deepEqual(addTime(['21:00'], '08:00'), ['08:00', '21:00']);
  assert.deepEqual(addTime(['08:00'], '08:00'), ['08:00']);
  assert.deepEqual(addTime(['08:00'], '8:00'), ['08:00']);
  assert.deepEqual(addTime(['08:00'], '24:00'), ['08:00']);
  const full = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0') + ':00');
  assert.deepEqual(addTime(full, '08:30'), full);
  assert.deepEqual(removeTime(['08:00', '21:00'], '08:00'), ['21:00']);
  assert.deepEqual(removeTime(['08:00'], '09:00'), ['08:00']);
});

test('clockFromParts: 12 AM is midnight and 12 PM is noon', () => {
  assert.equal(clockFromParts(12, 0, 'AM'), '00:00');
  assert.equal(clockFromParts(12, 30, 'PM'), '12:30');
  assert.equal(clockFromParts(8, 5, 'AM'), '08:05');
  assert.equal(clockFromParts(9, 0, 'PM'), '21:00');
});

test('timePresets are real times in clock order', () => {
  assert.deepEqual(
    timePresets.map((p) => p.time),
    ['08:00', '14:00', '21:00'],
  );
  assert.deepEqual(
    timePresets.reduce((times, p) => addTime(times, p.time), []),
    ['08:00', '14:00', '21:00'],
  );
});

test('scheduleText and parseFrequency', () => {
  assert.equal(
    scheduleText({ frequencyType: 'FIXED_TIMES', fixedTimes: ['08:00', '21:00'] }),
    '8:00 AM · 9:00 PM',
  );
  assert.equal(
    scheduleText({ frequencyType: 'INTERVAL_HOURS', intervalHours: 8 }),
    'Every 8 hours',
  );
  assert.equal(scheduleText({ frequencyType: 'INTERVAL_HOURS', intervalHours: 1 }), 'Every hour');
  assert.equal(
    scheduleText({ frequencyType: 'PRN', minIntervalHours: 6 }),
    'As needed · recorded gap between doses: 6 hours',
  );
  assert.equal(
    scheduleText({ frequencyType: 'PRN', minIntervalHours: 1 }),
    'As needed · recorded gap between doses: 1 hour',
  );
  assert.equal(parseFrequency('PRN'), 'PRN');
  assert.equal(parseFrequency('INTERVAL_HOURS'), 'INTERVAL_HOURS');
  assert.equal(parseFrequency('anything else'), 'FIXED_TIMES');
});

const fields = (patch = {}) => ({
  name: 'Fictional tablet',
  dosage: '1 tablet',
  instructions: 'With water',
  source: 'Fictional clinician',
  frequency: 'FIXED_TIMES',
  times: ['08:00'],
  hours: 8,
  start: '2026-12-25T08:00',
  end: '',
  ...patch,
});

test('medicineErrors: a complete form has none', () => {
  assert.deepEqual(medicineErrors(fields()), {});
  assert.deepEqual(medicineErrors(fields({ end: '2026-12-31T08:00' })), {});
  assert.deepEqual(medicineErrors(fields({ frequency: 'INTERVAL_HOURS', times: [] })), {});
  assert.deepEqual(medicineErrors(fields({ frequency: 'PRN', times: [], hours: 168 })), {});
});

test('medicineErrors: every required text is named at its own field', () => {
  const errors = medicineErrors(
    fields({ name: ' ', dosage: '', instructions: '', source: '', start: '' }),
  );
  assert.deepEqual(Object.keys(errors).sort(), [
    'dosage',
    'instructions',
    'name',
    'source',
    'start',
  ]);
  assert.ok(medicineErrors(fields({ name: 'x'.repeat(201) })).name);
  assert.equal(medicineErrors(fields({ name: 'x'.repeat(200) })).name, undefined);
  assert.ok(medicineErrors(fields({ dosage: 'x'.repeat(201) })).dosage);
  assert.ok(medicineErrors(fields({ instructions: 'x'.repeat(2001) })).instructions);
  assert.ok(medicineErrors(fields({ source: 'x'.repeat(501) })).source);
});

test('medicineErrors: times and hours are checked for the chosen schedule only', () => {
  assert.equal(medicineErrors(fields({ times: [] })).times, 'Add at least one time.');
  assert.ok(medicineErrors(fields({ times: ['08:00', '08:00'] })).times);
  assert.ok(medicineErrors(fields({ times: ['8 am'] })).times);
  assert.equal(medicineErrors(fields({ times: [], hours: 0 })).hours, undefined);
  for (const hours of [0, 169, 1.5, Number.NaN])
    assert.ok(medicineErrors(fields({ frequency: 'PRN', hours })).hours, String(hours));
  assert.equal(medicineErrors(fields({ frequency: 'INTERVAL_HOURS', hours: 1 })).hours, undefined);
});

test('medicineErrors: the end must be a full date and time after the start', () => {
  assert.ok(medicineErrors(fields({ end: '2026-12-25T08:00' })).end);
  assert.ok(medicineErrors(fields({ end: '2026-12-24T08:00' })).end);
  assert.ok(medicineErrors(fields({ end: 'T08:00' })).end);
  assert.equal(medicineErrors(fields({ end: '2026-12-25T08:01' })).end, undefined);
});

test('medicineErrors: the start may be any day; a new or changed end must not have passed', () => {
  const now = new Date(2026, 11, 26, 10, 30);
  const form = (patch) => medicineErrors(fields({ now, ...patch }));
  // Started years ago or starting next month: both are real cases.
  assert.deepEqual(form({ start: '2019-03-01T08:00' }), {});
  assert.deepEqual(form({ start: '2027-01-15T08:00' }), {});
  assert.equal(
    form({ start: '0026-12-01T08:00' }).start,
    'Check the year: that date is too far away.',
  );
  assert.deepEqual(form({ start: '2026-12-01T08:00', end: '2026-12-26T21:00' }), {});
  assert.equal(
    form({ start: '2026-12-01T08:00', end: '2026-12-20T08:00' }).end,
    'Choose today or a later date.',
  );
  assert.equal(
    form({ start: '2026-12-01T08:00', end: '2026-12-26T09:00' }).end,
    'That time has already passed today. Choose a later time.',
  );
  // "After the start" is said first when both are wrong.
  assert.equal(
    form({ start: '2026-12-21T08:00', end: '2026-12-20T08:00' }).end,
    'The end must be after the start.',
  );
  // A medicine that already ended keeps its end while other details are corrected.
  assert.deepEqual(
    form({ start: '2026-12-01T08:00', end: '2026-12-20T08:00', keptEnd: '2026-12-20T08:00' }),
    {},
  );
});
