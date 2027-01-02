import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EARLIEST_DAY,
  dayBounds,
  dayProblem,
  latestDay,
  localDay,
  localMinute,
  problems,
  rangeBounds,
  whenProblem,
} from '../src/date-limits.mts';

// 26 December 2026, 11:35 on the device's own clock.
const now = new Date(2026, 11, 26, 11, 35, 20);
const today = '2026-12-26';

test('localMinute and localDay write the device’s own date and time', () => {
  assert.equal(localMinute(now), '2026-12-26T11:35');
  assert.equal(localDay(now), today);
  assert.equal(localMinute(new Date(2027, 0, 5, 9, 4)), '2027-01-05T09:04');
});

test('dayBounds: what the picker offers under each rule', () => {
  assert.deepEqual(dayBounds('todayOrPast', today), { min: EARLIEST_DAY, max: today });
  assert.deepEqual(dayBounds('todayOrFuture', today), { min: today, max: '2036-12-31' });
  assert.deepEqual(dayBounds('any', today), { min: EARLIEST_DAY, max: '2036-12-31' });
  assert.equal(latestDay('2028-02-29'), '2038-12-31');
});

test('dayProblem: something that already happened cannot be dated in the future', () => {
  assert.equal(dayProblem('todayOrPast', today, today), '');
  assert.equal(dayProblem('todayOrPast', '2026-12-25', today), '');
  assert.equal(dayProblem('todayOrPast', '1990-05-01', today), '');
  assert.equal(dayProblem('todayOrPast', '2026-12-27', today), problems.futureDay);
  assert.equal(dayProblem('todayOrPast', '1899-12-31', today), problems.year);
  assert.equal(dayProblem('todayOrPast', '0026-12-01', today), problems.year);
});

test('dayProblem: something being planned cannot be dated in the past', () => {
  assert.equal(dayProblem('todayOrFuture', today, today), '');
  assert.equal(dayProblem('todayOrFuture', '2027-01-01', today), '');
  assert.equal(dayProblem('todayOrFuture', '2026-12-25', today), problems.pastDay);
  assert.equal(dayProblem('todayOrFuture', '2036-12-31', today), '');
  assert.equal(dayProblem('todayOrFuture', '2037-01-01', today), problems.year);
});

test('dayProblem: "any" accepts past and future but not a slipped year', () => {
  for (const day of ['1950-01-01', '2026-12-25', today, '2030-06-01'])
    assert.equal(dayProblem('any', day, today), '');
  assert.equal(dayProblem('any', '1800-01-01', today), problems.year);
  assert.equal(dayProblem('any', '2126-01-01', today), problems.year);
});

test('dayProblem: an unchanged value is never refused, and an empty one is not judged here', () => {
  assert.equal(dayProblem('todayOrFuture', '2026-12-01', today, '2026-12-01'), '');
  assert.equal(dayProblem('todayOrFuture', '2026-12-02', today, '2026-12-01'), problems.pastDay);
  assert.equal(dayProblem('todayOrPast', '', today), '');
  assert.equal(dayProblem('todayOrPast', '26/12/2026', today), '');
});

test('whenProblem: a planned time must not have passed, to the minute', () => {
  assert.equal(whenProblem('todayOrFuture', '2026-12-26T11:35', now), '');
  assert.equal(whenProblem('todayOrFuture', '2026-12-26T18:00', now), '');
  assert.equal(whenProblem('todayOrFuture', '2026-12-27T00:00', now), '');
  assert.equal(whenProblem('todayOrFuture', '2026-12-26T11:34', now), problems.pastTime);
  assert.equal(whenProblem('todayOrFuture', '2026-12-26T09:00', now), problems.pastTime);
  assert.equal(whenProblem('todayOrFuture', '2026-12-25T18:00', now), problems.pastDay);
  assert.equal(whenProblem('todayOrFuture', '2046-01-01T09:00', now), problems.year);
});

test('whenProblem: something that happened cannot be timed in the future', () => {
  assert.equal(whenProblem('todayOrPast', '2026-12-26T11:35', now), '');
  assert.equal(whenProblem('todayOrPast', '2026-12-26T08:00', now), '');
  assert.equal(whenProblem('todayOrPast', '2026-12-20T23:59', now), '');
  assert.equal(whenProblem('todayOrPast', '2026-12-26T11:36', now), problems.futureTime);
  assert.equal(whenProblem('todayOrPast', '2026-12-27T08:00', now), problems.futureDay);
});

test('whenProblem: "any" has no clock rule; unchanged and unfinished values pass', () => {
  assert.equal(whenProblem('any', '2026-12-26T00:00', now), '');
  assert.equal(whenProblem('any', '2020-01-01T09:00', now), '');
  assert.equal(whenProblem('any', '2030-01-01T09:00', now), '');
  assert.equal(whenProblem('any', '1800-01-01T09:00', now), problems.year);
  // A handover whose time has passed can still have its title corrected.
  assert.equal(whenProblem('todayOrFuture', '2026-12-01T09:00', now, '2026-12-01T09:00'), '');
  assert.equal(
    whenProblem('todayOrFuture', '2026-12-01T10:00', now, '2026-12-01T09:00'),
    problems.pastDay,
  );
  assert.equal(whenProblem('todayOrFuture', '', now), '');
  assert.equal(whenProblem('todayOrFuture', 'T09:00', now), '');
});

test('rangeBounds: "from" and "to" stay on their own side of each other', () => {
  assert.deepEqual(rangeBounds('todayOrPast', today, '', ''), {
    from: { min: EARLIEST_DAY, max: today },
    to: { min: EARLIEST_DAY, max: today },
  });
  assert.deepEqual(rangeBounds('todayOrPast', today, '2026-12-01', '2026-12-20'), {
    from: { min: EARLIEST_DAY, max: '2026-12-20' },
    to: { min: '2026-12-01', max: today },
  });
  // A value outside the rule does not narrow the other side.
  assert.deepEqual(rangeBounds('todayOrPast', today, '2027-05-01', 'x').to, {
    min: EARLIEST_DAY,
    max: today,
  });
});
