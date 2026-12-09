import test from 'node:test';
import assert from 'node:assert/strict';
import { scheduleSlots } from '../server/schedules.mjs';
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
