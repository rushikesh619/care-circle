import test from 'node:test';
import assert from 'node:assert/strict';
import { noteSummaryText, statusTone } from '../src/handover-display.mts';
import { joinLocal, minuteChoices, splitLocal } from '../src/time-12h.mts';
import {
  noteCountsFromGroups,
  noteCountsOf,
  noteSeverities,
  noteSummary,
} from '../server/note-rules.mts';

test('every handover status has its own tone; cancelled never looks completed', () => {
  assert.equal(statusTone('COMPLETED'), 'success');
  assert.equal(statusTone('CANCELLED'), 'danger');
  assert.notEqual(statusTone('CANCELLED'), statusTone('COMPLETED'));
  assert.equal(statusTone('UNASSIGNED'), 'warning');
  assert.equal(statusTone('SOMETHING_NEW'), 'neutral');
  const tones = ['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'].map(statusTone);
  assert.equal(new Set(tones).size, tones.length);
});

test('note counts keep known severities only and fill the summary with zeros', () => {
  assert.deepEqual(noteSeverities, ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
  assert.deepEqual(noteCountsOf({ LOW: 2, HIGH: 0, CRITICAL: 1.5, OTHER: 4, MEDIUM: -1 }), {
    LOW: 2,
  });
  assert.deepEqual(noteSummary(undefined), {
    total: 0,
    LOW: 0,
    MEDIUM: 0,
    HIGH: 0,
    CRITICAL: 0,
    UNRATED: 0,
  });
  assert.deepEqual(noteSummary({ LOW: 2, CRITICAL: 1, UNRATED: 1 }), {
    total: 4,
    LOW: 2,
    MEDIUM: 0,
    HIGH: 0,
    CRITICAL: 1,
    UNRATED: 1,
  });
});

test('notes stored before severities count as unrated, never as a guessed level', () => {
  assert.deepEqual(
    noteCountsFromGroups([
      { _id: 'HIGH', n: 2 },
      { _id: null, n: 3 },
      { _id: 'bogus', n: 1 },
    ]),
    { HIGH: 2, UNRATED: 4 },
  );
});

test('the note summary reads most severe first', () => {
  const summary = { total: 4, LOW: 2, MEDIUM: 0, HIGH: 0, CRITICAL: 1, UNRATED: 1 };
  assert.equal(noteSummaryText(summary), '4 notes: 1 Critical, 2 Low, 1 without severity');
  assert.equal(
    noteSummaryText({ total: 1, LOW: 0, MEDIUM: 1, HIGH: 0, CRITICAL: 0, UNRATED: 0 }),
    '1 note: 1 Medium',
  );
});

test('12-hour times round-trip through the 24-hour local value', () => {
  assert.deepEqual(splitLocal('2026-12-26T00:05'), {
    date: '2026-12-26',
    hour: 12,
    minute: 5,
    period: 'AM',
  });
  assert.deepEqual(splitLocal('2026-12-26T12:30'), {
    date: '2026-12-26',
    hour: 12,
    minute: 30,
    period: 'PM',
  });
  assert.equal(splitLocal('2026-12-26T15:45').hour, 3);
  for (const v of ['2026-12-26T00:00', '2026-12-26T11:59', '2026-12-26T12:00', '2026-12-26T23:07'])
    assert.equal(joinLocal(splitLocal(v)), v);
  assert.equal(
    joinLocal({ date: '2026-12-26', hour: 9, minute: 0, period: 'PM' }),
    '2026-12-26T21:00',
  );
  assert.equal(joinLocal({ date: '', hour: 9, minute: 0, period: 'PM' }), '');
  assert.deepEqual(splitLocal(''), { date: '', hour: 9, minute: 0, period: 'AM' });
});

test('minute choices are 5-minute steps and keep an existing odd minute', () => {
  assert.equal(minuteChoices(10).length, 12);
  assert.deepEqual(minuteChoices(7).slice(0, 4), [0, 5, 7, 10]);
});
