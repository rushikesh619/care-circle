import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditEntityTypes,
  dateOrders,
  enumParam,
  inviteStatusFilter,
  inviteStatuses,
  listOrder,
  queryFingerprint,
  textSearch,
} from '../server/list-order.mts';

const invalid = (e) => e.status === 400 && e.code === 'INVALID_REQUEST';

test('date orders default to newest and reject unknown names', () => {
  const orders = dateOrders('occurredAt');
  assert.deepEqual(listOrder(undefined, orders, 'newest'), { field: 'occurredAt', order: -1 });
  assert.deepEqual(listOrder('oldest', orders, 'newest'), { field: 'occurredAt', order: 1 });
  for (const raw of ['', 'createdAt', 'scheduled-asc', ['oldest']])
    assert.throws(() => listOrder(raw, orders, 'newest'), invalid);
});

test('enum parameters accept listed values only; empty means no filter', () => {
  assert.equal(enumParam(undefined, inviteStatuses), undefined);
  assert.equal(enumParam('', inviteStatuses), undefined);
  assert.equal(enumParam('REVOKED', inviteStatuses), 'REVOKED');
  assert.equal(enumParam('DOSE', auditEntityTypes), 'DOSE');
  for (const raw of ['revoked', 'PENDING ', ['PENDING'], { $ne: 'X' }, 1])
    assert.throws(() => enumParam(raw, inviteStatuses), invalid);
});

test('text search escapes regex metacharacters, trims, and caps length', () => {
  assert.equal(textSearch(undefined), undefined);
  assert.equal(textSearch('   '), undefined);
  assert.deepEqual(textSearch(' Para.cetamol (500) '), {
    $regex: 'Para\\.cetamol \\(500\\)',
    $options: 'i',
  });
  const r = new RegExp(textSearch('a+b*').$regex, 'i');
  assert.ok(r.test('A+B*'));
  assert.ok(!r.test('aaab'));
  assert.throws(() => textSearch('x'.repeat(101)), invalid);
  assert.throws(() => textSearch({ $gt: '' }), invalid);
});

test('query fingerprint ignores cursor, limit and key order', () => {
  const a = queryFingerprint({ status: 'PENDING', sort: 'oldest', cursor: 'c1', limit: '5' });
  const b = queryFingerprint({ sort: 'oldest', limit: '20', status: 'PENDING' });
  assert.equal(a, b);
  assert.notEqual(a, queryFingerprint({ sort: 'newest', status: 'PENDING' }));
  assert.notEqual(a, queryFingerprint({ sort: 'oldest' }));
});

test('invite status filters match the read model, including expiry', () => {
  const now = new Date('2030-01-01T00:00:00Z');
  const rows = [
    { status: 'PENDING', expiresAt: new Date('2030-01-02T00:00:00Z') },
    { status: 'PENDING', expiresAt: new Date('2029-12-31T00:00:00Z') },
    { status: 'EXPIRED', expiresAt: new Date('2029-12-31T00:00:00Z') },
    { status: 'REVOKED', expiresAt: new Date('2030-01-02T00:00:00Z') },
  ];
  // Minimal evaluator for the operators the filter uses.
  const field = (row, k, cond) =>
    cond && typeof cond === 'object' && !(cond instanceof Date)
      ? ('$gt' in cond ? +row[k] > +cond.$gt : true) &&
        ('$lte' in cond ? +row[k] <= +cond.$lte : true)
      : row[k] === cond;
  const matches = (row, f) =>
    Object.entries(f).every(([k, v]) =>
      k === '$or' ? v.some((x) => matches(row, x)) : field(row, k, v),
    );
  const pick = (s) =>
    rows.filter((r) => matches(r, inviteStatusFilter(s, now))).map((r) => rows.indexOf(r));
  assert.deepEqual(pick('PENDING'), [0]);
  assert.deepEqual(pick('EXPIRED'), [1, 2]);
  assert.deepEqual(pick('REVOKED'), [3]);
  assert.deepEqual(pick('ACCEPTED'), []);
});
