import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyFilters,
  enumLabel,
  filterLocal,
  filtersSet,
  parseDateSort,
  withDayRange,
  withListQuery,
  zoneDayStart,
} from '../src/list-query.mts';

test('default list state adds nothing to the URL, so existing requests are unchanged', () => {
  assert.equal(withListQuery('/notifications', emptyFilters()), '/notifications');
  assert.equal(
    withListQuery('/groups/g/medication-logs?date=2030-01-02', emptyFilters()),
    '/groups/g/medication-logs?date=2030-01-02',
  );
  assert.equal(
    withListQuery('/groups/g/invites?limit=20', emptyFilters()),
    '/groups/g/invites?limit=20',
  );
});

test('filters are trimmed, encoded, emitted in a stable order, and sort only when not default', () => {
  const url = withListQuery('/p?limit=20', {
    sort: 'oldest',
    values: { type: 'DELETE', status: 'IN_REVIEW', q: '  a&b=c ', empty: '   ' },
  });
  assert.equal(url, '/p?limit=20&q=a%26b%3Dc&status=IN_REVIEW&type=DELETE&sort=oldest');
  const reordered = withListQuery('/p?limit=20', {
    sort: 'oldest',
    values: { status: 'IN_REVIEW', type: 'DELETE', q: 'a&b=c' },
  });
  assert.equal(url, reordered);
});

test('sort parsing falls back to newest; enum labels read naturally', () => {
  assert.equal(parseDateSort('oldest'), 'oldest');
  assert.equal(parseDateSort('anything'), 'newest');
  assert.equal(enumLabel('PENDING_APPROVAL'), 'Pending approval');
  assert.equal(enumLabel(''), '');
});

test('clear-filters visibility compares against each list’s own defaults', () => {
  const regimen = { sort: 'newest', values: { isActive: 'true' } };
  assert.equal(filtersSet(regimen, regimen), false);
  assert.equal(filtersSet({ sort: 'newest', values: { isActive: '' } }, regimen), true);
  assert.equal(filtersSet({ sort: 'newest', values: { q: ' ' } }), false);
  assert.equal(filtersSet({ sort: 'oldest', values: {} }), true);
});

test('local midnight is computed in the care circle time zone, across DST changes', () => {
  assert.equal(zoneDayStart('2026-12-16', 'Asia/Kolkata'), '2026-12-15T18:30:00.000Z');
  assert.equal(zoneDayStart('2026-03-08', 'America/New_York'), '2026-03-08T05:00:00.000Z');
  assert.equal(zoneDayStart('2026-03-08', 'America/New_York', 1), '2026-03-09T04:00:00.000Z');
  assert.equal(zoneDayStart('2026-11-01', 'America/New_York', 1), '2026-11-02T05:00:00.000Z');
  assert.equal(zoneDayStart('16/12/2026', 'UTC'), null);
});

test('a day range becomes inclusive from and exclusive to instants', () => {
  const r = withDayRange(
    { sort: 'newest', values: { fromDay: '2030-01-01', toDay: '2030-01-03', entryType: 'X' } },
    'UTC',
  );
  assert.deepEqual(r.values, {
    entryType: 'X',
    from: '2030-01-01T00:00:00.000Z',
    to: '2030-01-04T00:00:00.000Z',
  });
  assert.deepEqual(withDayRange(emptyFilters(), 'UTC').values, {});
});

test('local filtering matches text and predicate, then sorts by name either way', () => {
  const rows = [
    { name: 'bob', role: 'CAREGIVER' },
    { name: 'Alice', role: 'FAMILY_MEMBER' },
    { name: 'carol', role: 'CAREGIVER' },
  ];
  const names = (o) =>
    filterLocal(rows, { fields: (r) => [r.name], sortKey: (r) => r.name, ...o }).map((r) => r.name);
  assert.deepEqual(names({}), ['Alice', 'bob', 'carol']);
  assert.deepEqual(names({ descending: true }), ['carol', 'bob', 'Alice']);
  assert.deepEqual(names({ match: (r) => r.role === 'CAREGIVER' }), ['bob', 'carol']);
  assert.deepEqual(names({ text: '  AL ' }), ['Alice']);
});
