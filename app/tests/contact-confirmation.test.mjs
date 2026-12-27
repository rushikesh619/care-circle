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

test('choosing another default number keeps the confirmation; a different number ends it', () => {
  const before = {
    id: 'c1',
    name: 'Dr A',
    category: 'DOCTOR',
    phone: '+12025550101',
    otherPhones: ['+12025550103', '+12025550105'],
    priority: 1,
    verifiedAt: new Date(),
    verifiedBy: 'u1',
  };
  // The same three numbers with another one first.
  const swapped = {
    ...before,
    phone: '+12025550105',
    otherPhones: ['+12025550103', '+12025550101'],
  };
  assert.deepEqual(retainContactConfirmation(before, swapped), {
    verifiedAt: before.verifiedAt,
    verifiedBy: 'u1',
  });
  // Moved in the list as well: still the same contact and numbers.
  assert.ok(retainContactConfirmation(before, { ...swapped, priority: 3 }).verifiedAt);
  // One number replaced by a new one while the default changes.
  assert.equal(
    retainContactConfirmation(before, {
      ...before,
      phone: '+12025550103',
      otherPhones: ['+12025550101', '+12025550199'],
    }).verifiedAt,
    null,
  );
  // A number moved out of the list is a removal, whatever the order of the rest.
  assert.equal(
    retainContactConfirmation(before, {
      ...before,
      phone: '+12025550105',
      otherPhones: ['+12025550101'],
    }).verifiedAt,
    null,
  );
});
