import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canGoLater,
  dayBox,
  dayDescription,
  markLegend,
  shiftWeek,
  weekProgress,
  weekTitle,
} from '../src/dose-week-rules.mts';

const day = (date, counts = {}) => ({
  date,
  taken: 0,
  skipped: 0,
  missed: 0,
  notYet: 0,
  cancelled: 0,
  asNeeded: 0,
  ...counts,
});

test('the heading says "Last 7 days" only for the week that ends today', () => {
  assert.equal(weekTitle('2026-12-21', '2026-12-27', '2026-12-27'), 'Last 7 days · 21–27 December');
  assert.equal(weekTitle('2026-12-14', '2026-12-20', '2026-12-27'), '14–20 December');
  assert.equal(weekTitle('2026-11-28', '2026-12-04', '2026-12-27'), '28 November – 4 December');
  assert.equal(
    weekTitle('2026-12-29', '2027-01-04', '2027-01-10'),
    '29 December 2026 – 4 January 2027',
  );
  assert.equal(weekTitle('2025-03-03', '2025-03-09', '2026-12-27'), '3–9 March 2025');
  assert.equal(weekTitle('bad', '2026-12-27', '2026-12-27'), 'bad – 2026-12-27');
});

test('Earlier and Later move by seven days; Later stops at the week ending today', () => {
  assert.equal(shiftWeek('2026-12-27', -1), '2026-12-20');
  assert.equal(shiftWeek('2026-12-20', 1), '2026-12-27');
  assert.equal(shiftWeek('2027-01-02', -1), '2026-12-26');
  assert.equal(canGoLater('2026-12-20', '2026-12-27'), true);
  assert.equal(canGoLater('2026-12-27', '2026-12-27'), false);
});

test('the line under the heading counts the planned doses of the seven days', () => {
  const days = [
    day('2026-12-21', { taken: 5 }),
    day('2026-12-22', { taken: 4, missed: 1 }),
    day('2026-12-23', { taken: 4, skipped: 1, cancelled: 2 }),
    day('2026-12-24', { taken: 5 }),
    day('2026-12-25', { taken: 5 }),
    day('2026-12-26', { taken: 4, missed: 1, asNeeded: 2 }),
    day('2026-12-27', { taken: 1, notYet: 2 }),
  ];
  assert.deepEqual(weekProgress(days, '2026-12-27'), {
    total: 33,
    taken: 28,
    asNeeded: 2,
    text: '28 of 33 doses taken · 2 missed · 1 skipped · 2 still to come today · 2 as needed',
  });
  // An earlier week with doses left unmarked does not speak of today.
  assert.equal(
    weekProgress([day('2026-12-20', { notYet: 1, taken: 1 })], '2026-12-27').text,
    '1 of 2 doses taken · 1 not marked yet',
  );
  assert.equal(
    weekProgress([day('2026-12-20', { taken: 1 })], '2026-12-27').text,
    '1 of 1 dose taken',
  );
  assert.deepEqual(weekProgress([day('2026-12-20', { cancelled: 3 })], '2026-12-27'), {
    total: 0,
    taken: 0,
    asNeeded: 0,
    text: 'No doses were planned in these seven days',
  });
});

test('a day box shows the short weekday and the day of the month', () => {
  assert.deepEqual(dayBox('2026-12-23'), { weekday: 'Wed', day: '23' });
  assert.deepEqual(dayBox('2027-01-03'), { weekday: 'Sun', day: '3' });
  assert.deepEqual(dayBox('2026-02-30'), { weekday: '', day: '2026-02-30' });
});

test('a day box is named in words, with the counts in the legend order', () => {
  assert.equal(
    dayDescription('Amlodipine', '2026-12-23', ['TAKEN', 'MISSED'], 0),
    'Open Wednesday 23 December for Amlodipine: 1 taken, 1 missed',
  );
  assert.equal(
    dayDescription('Metformin', '2026-12-27', ['SCHEDULED', 'TAKEN', 'SCHEDULED'], 1),
    'Open Sunday 27 December for Metformin: 1 taken, 2 not yet marked, 1 as needed',
  );
  assert.equal(
    dayDescription('Zinc', '2026-12-24', [], 0),
    'Open Thursday 24 December for Zinc: no doses',
  );
  assert.deepEqual(
    markLegend.map((m) => m.label),
    ['Taken', 'Missed', 'Skipped', 'Not yet'],
  );
});
