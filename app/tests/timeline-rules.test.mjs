import assert from 'node:assert/strict';
import test from 'node:test';
import {
  dayHeading,
  dayIn,
  entryActor,
  entryTarget,
  entryTime,
  eventFamily,
  eventLabel,
  eventLabels,
  filterCount,
  groupByDay,
  NOTE_MAX,
  summaryLabel,
  timelineEmpty,
} from '../src/timeline-rules.mts';

const zone = 'Asia/Kolkata';
// 27 December 2026, 10:00 in India.
const now = new Date('2026-12-27T04:30:00Z');

test('every entry type has a plain name and a family; an unknown type is still readable', () => {
  const types = Object.keys(eventLabels);
  assert.equal(types.length, 10);
  for (const type of types) {
    assert.doesNotMatch(eventLabel(type), /_/);
    assert.ok(['handover', 'medicine', 'people', 'document', 'note'].includes(eventFamily(type)));
  }
  assert.equal(eventLabel('TASK_COMPLETED'), 'Handover completed');
  assert.equal(eventLabel('EMERGENCY_NOTE'), 'Coordination note');
  assert.equal(eventLabel('SOMETHING_NEW_HERE'), 'Something new here');
  assert.equal(eventLabel(''), 'Activity');
  assert.equal(eventFamily('TASK_CORRECTED'), 'handover');
  assert.equal(eventFamily('MEDICATION_STOPPED'), 'medicine');
  assert.equal(eventFamily('DOCUMENT_UPLOADED'), 'document');
  assert.equal(eventFamily('EMERGENCY_NOTE'), 'note');
  assert.equal(eventFamily('MEMBER_JOINED'), 'people');
  assert.equal(eventFamily('GROUP_CREATED'), 'people');
  assert.equal(eventFamily('SOMETHING_NEW_HERE'), 'people');
  // All five families are in use, so each colour means something.
  assert.equal(new Set(types.map(eventFamily)).size, 5);
  assert.equal(summaryLabel('handover'), 'Outcome summary');
  assert.equal(summaryLabel('medicine'), 'Recorded instructions');
  for (const family of ['people', 'document', 'note']) assert.equal(summaryLabel(family), 'Note');
});

test('who recorded an entry: the name sent, the member, "A member", or nothing at all', () => {
  const members = [{ userId: 'u1', name: 'Asha' }];
  assert.equal(entryActor({ actorName: 'Ravi', actorId: 'u1' }, members), 'Ravi');
  assert.equal(entryActor({ actorId: 'u1' }, members), 'Asha');
  // Someone who has left the circle.
  assert.equal(entryActor({ actorId: 'gone' }, members), 'A member');
  // Nobody named: the card leaves the line out; it never says "Not recorded".
  assert.equal(entryActor({}, members), '');
  assert.equal(entryActor({ actorId: null }, members), '');
  assert.equal(entryActor({ actorName: '', actorId: null }, members), '');
});

test('a moment belongs to the day on the circle’s clock, not the device’s or UTC’s', () => {
  // 20:00 UTC on the 26th is 01:30 on the 27th in India.
  assert.equal(dayIn('2026-12-26T20:00:00Z', zone), '2026-12-27');
  assert.equal(dayIn('2026-12-26T18:29:59Z', zone), '2026-12-26');
  assert.equal(dayIn('2026-12-26T20:00:00Z', 'UTC'), '2026-12-26');
  assert.equal(dayIn('not a date', zone), '');
  assert.equal(dayIn('2026-12-26T20:00:00Z', 'Not/A_Zone'), '');
});

test('a day is headed Today, Yesterday, or its date in full', () => {
  assert.equal(dayHeading('2026-12-27', '2026-12-27'), 'Today');
  assert.equal(dayHeading('2026-12-26', '2026-12-27'), 'Yesterday');
  assert.equal(dayHeading('2026-12-25', '2026-12-27'), 'Friday, 25 December 2026');
  // Across a month and a year.
  assert.equal(dayHeading('2026-12-31', '2027-01-01'), 'Yesterday');
  assert.equal(dayHeading('2026-02-28', '2026-03-01'), 'Yesterday');
  assert.equal(dayHeading('2024-02-29', '2026-12-27'), 'Thursday, 29 February 2024');
  // A day after "today" (a clock set wrong) is shown by its date, never as Today.
  assert.equal(dayHeading('2026-12-28', '2026-12-27'), 'Monday, 28 December 2026');
  assert.equal(dayHeading('', '2026-12-27'), 'Earlier');
  assert.equal(dayHeading('2026-12-27', ''), 'Sunday, 27 December 2026');
});

test('entries are gathered under their day in the order given, newest or oldest first', () => {
  const entry = (id, occurredAt) => ({ id, occurredAt });
  const newestFirst = [
    entry('a', '2026-12-27T04:00:00Z'),
    entry('b', '2026-12-26T19:00:00Z'), // 00:30 on the 27th in India
    entry('c', '2026-12-26T12:00:00Z'),
    entry('d', '2026-12-20T05:00:00Z'),
  ];
  const groups = groupByDay(newestFirst, zone, now);
  assert.deepEqual(
    groups.map((g) => [g.day, g.heading, g.entries.map((e) => e.id).join('')]),
    [
      ['2026-12-27', 'Today', 'ab'],
      ['2026-12-26', 'Yesterday', 'c'],
      ['2026-12-20', 'Sunday, 20 December 2026', 'd'],
    ],
  );
  const oldestFirst = groupByDay([...newestFirst].reverse(), zone, now);
  assert.deepEqual(
    oldestFirst.map((g) => g.entries.map((e) => e.id).join('')),
    ['d', 'c', 'ba'],
  );
  assert.deepEqual(groupByDay([], zone, now), []);
  // The same entries on another clock fall on other days.
  assert.equal(groupByDay(newestFirst, 'UTC', now).length, 3);
  assert.equal(groupByDay(newestFirst, 'UTC', now)[1].entries.length, 2);
  // An entry with an unreadable time is kept, under "Earlier".
  assert.equal(groupByDay([entry('x', 'nope')], zone, now)[0].heading, 'Earlier');
});

test('a card shows the time only, with how long ago for today', () => {
  assert.equal(entryTime('2026-12-27T03:42:00Z', zone, now), '9:12 am · 48 minutes ago');
  assert.equal(entryTime('2026-12-27T04:29:50Z', zone, now), '9:59 am · just now');
  assert.equal(entryTime('2026-12-26T19:00:00Z', zone, now), '12:30 am · 9 hours ago');
  // Yesterday and before: the heading has the day, the card the time.
  assert.equal(entryTime('2026-12-26T12:00:00Z', zone, now), '5:30 pm');
  assert.equal(entryTime('2026-12-20T05:00:00Z', zone, now), '10:30 am');
  assert.equal(entryTime('nope', zone, now), '');
  assert.equal(entryTime('2026-12-27T03:42:00Z', 'Not/A_Zone', now), '');
});

test('an empty list says why: not loaded, nothing matches, or nothing has happened yet', () => {
  assert.equal(timelineEmpty({ failed: false, filtered: false }), 'new');
  assert.equal(timelineEmpty({ failed: false, filtered: true }), 'filtered');
  // A failed load comes first: with filters or without, nothing is known.
  assert.equal(timelineEmpty({ failed: true, filtered: true }), 'failed');
  assert.equal(timelineEmpty({ failed: true, filtered: false }), 'failed');
});

test('the Filters button counts what narrows the list', () => {
  assert.equal(filterCount({}), 0);
  assert.equal(filterCount({ entryType: '', fromDay: '  ' }), 0);
  assert.equal(filterCount({ entryType: 'TASK_COMPLETED', fromDay: '2026-12-01', toDay: '' }), 2);
  assert.equal(filterCount({ entryType: undefined, toDay: '2026-12-27' }), 1);
  assert.equal(NOTE_MAX, 2000);
});

test('entryTarget: an entry leads to the record it is about, or to Team; a note leads nowhere', () => {
  const id = '0000000000000000000000a1';
  const entry = (entryType, sourceType, referenceId = id) => ({
    entryType,
    sourceType,
    referenceId,
  });
  assert.deepEqual(entryTarget(entry('TASK_COMPLETED', 'TASK')), {
    page: 'Handovers',
    record: id,
    action: 'Open handover',
  });
  assert.deepEqual(entryTarget(entry('TASK_CORRECTED', 'TASK')), {
    page: 'Handovers',
    record: id,
    action: 'Open handover',
  });
  for (const type of ['MEDICATION_STARTED', 'MEDICATION_UPDATED', 'MEDICATION_STOPPED'])
    assert.deepEqual(entryTarget(entry(type, 'MEDICATION')), {
      page: 'Medications',
      record: id,
      action: 'Open medicine',
    });
  assert.deepEqual(entryTarget(entry('DOCUMENT_UPLOADED', 'DOCUMENT')), {
    page: 'Vault',
    record: id,
    action: 'Open document',
  });
  // Joining and leaving are sent as about the circle: they lead to Team, with no record.
  for (const type of ['MEMBER_JOINED', 'MEMBER_REMOVED'])
    assert.deepEqual(entryTarget(entry(type, 'GROUP')), { page: 'Team', action: 'Open Team' });
  // A note is its own record, and the circle's creation has none.
  assert.equal(entryTarget(entry('EMERGENCY_NOTE', 'EMERGENCY_NOTE')), null);
  assert.equal(entryTarget(entry('GROUP_CREATED', 'GROUP')), null);
  // Anything that is not an id is never put into an address.
  for (const bad of ['', 'not-an-id', id + '/x', '0000000000000000000000A1'])
    assert.equal(entryTarget(entry('TASK_COMPLETED', 'TASK', bad)), null, bad);
  // A kind this version does not know has no button.
  assert.equal(entryTarget(entry('SOMETHING_NEW', 'SOMETHING')), null);
});
