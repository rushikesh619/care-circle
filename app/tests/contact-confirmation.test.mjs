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
