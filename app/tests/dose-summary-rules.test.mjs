import assert from 'node:assert/strict';
import test from 'node:test';
import { DateTime } from 'luxon';
import {
  MAX_DAY_MARKS,
  MAX_SUMMARY_MEDICINES,
  SUMMARY_DAYS,
  summarize,
  summaryWindow,
} from '../server/dose-summary-rules.mts';

const zone = 'Asia/Kolkata';
// 27 December 2026, 10:00 in Kolkata.
const now = DateTime.fromISO('2026-12-27T10:00', { zone }).toJSDate();
const local = (text) => DateTime.fromISO(text, { zone }).toJSDate();
const medicine = (id, name, isActive = true) => ({
  id,
  name,
  dosage: '5 mg',
  instructions: 'With water',
  isActive,
});
const dose = (medicationId, at, status, doseType = 'SCHEDULED', medicationName = 'Amlodipine') => ({
  medicationId,
  doseType,
  status,
  at: local(at),
  medicationName,
  dosage: '5 mg',
  instructions: 'With water',
});
const A = 'a'.repeat(24),
  B = 'b'.repeat(24);

test('the window is seven calendar days on the circle clock, ending today by default', () => {
  const w = summaryWindow(undefined, zone, now);
  assert.equal(SUMMARY_DAYS, 7);
  assert.equal(w.today, '2026-12-27');
  assert.deepEqual(w.dates, [
    '2026-12-21',
    '2026-12-22',
    '2026-12-23',
    '2026-12-24',
    '2026-12-25',
    '2026-12-26',
    '2026-12-27',
  ]);
  assert.equal(w.from.toISOString(), '2026-12-20T18:30:00.000Z');
  assert.equal(w.to.toISOString(), '2026-12-27T18:30:00.000Z');
  // At 23:30 UTC on the 26th it is already the 27th in Kolkata.
  assert.equal(
    summaryWindow(undefined, zone, new Date('2026-12-26T23:30:00Z')).today,
    '2026-12-27',
  );
});

test('another end day moves the whole window, across a month and a year', () => {
  const w = summaryWindow('2027-01-02', zone, now);
  assert.deepEqual(w.dates, [
    '2026-12-27',
    '2026-12-28',
    '2026-12-29',
    '2026-12-30',
    '2026-12-31',
    '2027-01-01',
    '2027-01-02',
  ]);
  assert.equal(w.today, '2026-12-27');
});

test('a day with a clock change is still one day', () => {
  // Europe/London moved its clocks back on 25 October 2026.
  const w = summaryWindow('2026-10-27', 'Europe/London', now);
  assert.equal(w.dates[0], '2026-10-21');
  assert.equal(w.from.toISOString(), '2026-10-20T23:00:00.000Z');
  assert.equal(w.to.toISOString(), '2026-10-28T00:00:00.000Z');
});

test('a malformed, impossible or out-of-range end day is refused', () => {
  for (const bad of [
    '2026-02-30',
    '2026-1-5',
    'today',
    '',
    20261227,
    null,
    '1899-12-31',
    '2101-01-01',
  ])
    assert.throws(
      () => summaryWindow(bad, zone, now),
      (e) => e.status === 400 && e.code === 'INVALID_REQUEST',
      String(bad),
    );
});

test('scheduled doses become marks in time order; cancelled and as-needed are counted', () => {
  const w = summaryWindow(undefined, zone, now);
  const out = summarize(
    w,
    zone,
    [
      dose(A, '2026-12-23T20:00', 'MISSED'),
      dose(A, '2026-12-23T08:00', 'TAKEN'),
      dose(A, '2026-12-24T08:00', 'SKIPPED'),
      dose(A, '2026-12-26T08:00', 'CANCELLED'),
      dose(A, '2026-12-26T15:00', 'TAKEN', 'PRN'),
      dose(A, '2026-12-26T16:00', 'SKIPPED', 'PRN'),
      dose(A, '2026-12-27T20:00', 'SCHEDULED'),
      // Outside the window: ignored.
      dose(A, '2026-12-20T08:00', 'TAKEN'),
      dose(A, '2026-12-28T08:00', 'SCHEDULED'),
    ],
    [medicine(A, 'Amlodipine')],
    true,
  );
  assert.equal(out.start, '2026-12-21');
  assert.equal(out.end, '2026-12-27');
  assert.equal(out.today, '2026-12-27');
  assert.equal(out.truncated, false);
  const [a] = out.medications;
  assert.deepEqual(
    a.days.map((d) => d.marks),
    [[], [], ['TAKEN', 'MISSED'], ['SKIPPED'], [], [], ['SCHEDULED']],
  );
  assert.deepEqual(a.days[5], { date: '2026-12-26', marks: [], cancelled: 1, asNeeded: 1 });
  assert.deepEqual(out.days[2], {
    date: '2026-12-23',
    taken: 1,
    skipped: 0,
    missed: 1,
    notYet: 0,
    cancelled: 0,
    asNeeded: 0,
  });
  assert.equal(out.days[6].notYet, 1);
});

test('medicines: current ones with no dose, gone ones named from their doses, in name order', () => {
  const w = summaryWindow(undefined, zone, now);
  const out = summarize(
    w,
    zone,
    [dose(B, '2026-12-25T09:00', 'TAKEN', 'SCHEDULED', 'Zinc')],
    [medicine(A, 'amlodipine')],
    true,
  );
  assert.deepEqual(
    out.medications.map((m) => [m.medicationId, m.name, m.isActive, m.days.length]),
    [
      [A, 'amlodipine', true, 7],
      [B, 'Zinc', false, 7],
    ],
  );
  // The contract's field is medicationId; no other id is sent.
  assert.equal(Object.hasOwn(out.medications[0], 'id'), false);
  assert.deepEqual(out.medications[0].days[0], {
    date: '2026-12-21',
    marks: [],
    cancelled: 0,
    asNeeded: 0,
  });
});

test('limits: a summary that could not read everything says so', () => {
  const w = summaryWindow(undefined, zone, now);
  assert.equal(summarize(w, zone, [], [], false).truncated, true);
  const many = Array.from({ length: MAX_DAY_MARKS + 2 }, (_, i) =>
    dose(
      A,
      DateTime.fromISO('2026-12-27T00:00', { zone })
        .plus({ minutes: i * 20 })
        .toISO(),
      'TAKEN',
    ),
  );
  const crowded = summarize(w, zone, many, [medicine(A, 'Amlodipine')], true);
  assert.equal(crowded.medications[0].days[6].marks.length, MAX_DAY_MARKS);
  assert.equal(crowded.days[6].taken, MAX_DAY_MARKS + 2);
  assert.equal(crowded.truncated, true);
  const medicines = Array.from({ length: MAX_SUMMARY_MEDICINES + 1 }, (_, i) =>
    medicine(String(i).padStart(24, '0'), 'Medicine ' + String(i).padStart(3, '0')),
  );
  const wide = summarize(w, zone, [], medicines, true);
  assert.equal(wide.medications.length, MAX_SUMMARY_MEDICINES);
  assert.equal(wide.truncated, true);
});
