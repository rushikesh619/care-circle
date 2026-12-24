import test from 'node:test';
import assert from 'node:assert/strict';
import { retainContactConfirmation } from '../server/group-rules.mjs';
test('saved contact confirmation survives priority edit, resets on identity or phone change', () => {
  const before = {
    name: 'Synthetic doctor',
    category: 'DOCTOR',
    phone: '+12025550101',
    priority: 1,
    verifiedAt: new Date(),
    verifiedBy: 'u',
  };
  assert.deepEqual(retainContactConfirmation(before, { ...before, priority: 2 }), {
    verifiedAt: before.verifiedAt,
    verifiedBy: 'u',
  });
  assert.equal(
    retainContactConfirmation(before, { ...before, phone: '+12025550102' }).verifiedAt,
    null,
  );
  assert.equal(retainContactConfirmation(null, before).verifiedAt, null);
});

test('contact confirmation resets when an extra number changes', () => {
  const before = {
    id: 'c1',
    name: 'Dr A',
    category: 'DOCTOR',
    phone: '+12025550101',
    otherPhones: ['+12025550103'],
    priority: 1,
    verifiedAt: new Date(),
    verifiedBy: 'u1',
  };
  assert.ok(retainContactConfirmation(before, { ...before, priority: 2 }).verifiedAt);
  assert.equal(retainContactConfirmation(before, { ...before, otherPhones: [] }).verifiedAt, null);
});
