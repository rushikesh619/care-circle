import test from 'node:test';
import assert from 'node:assert/strict';
import { taskReadable, taskWritable, dosePatch, canonical } from '../server/rules.mjs';
const task = { assigneeId: 'a', assignmentStatus: 'ACCEPTED', executionStatus: 'NOT_STARTED' };
test('CC-059/064: caregiver scope and exact assignee', () => {
  assert.equal(taskReadable('CAREGIVER', 'b', task), false);
  assert.equal(taskWritable('PRIMARY_ADMIN', 'b', task), false);
  assert.equal(taskWritable('CARE_RECIPIENT', 'a', task), false);
  assert.equal(taskWritable('CAREGIVER', 'a', task), true);
  assert.equal(taskWritable('CAREGIVER', 'a', { ...task, executionStatus: 'COMPLETED' }), false);
});
const now = new Date('2026-12-08T00:00:00Z'),
  dose = { doseType: 'SCHEDULED', status: 'SCHEDULED', createdAt: new Date(+now - 3600000) },
  body = { status: 'TAKEN', actedAt: now.toISOString() };
test('CC-008: skipped requires nonblank reason', () =>
  assert.throws(() => dosePatch(dose, { ...body, status: 'SKIPPED', skipReason: '  ' }, 'a', now), {
    code: 'SKIP_REASON_REQUIRED',
  }));
test('CC-040: terminal status rejects acknowledgment', () =>
  assert.throws(() => dosePatch({ ...dose, status: 'TAKEN' }, body, 'a', now), {
    code: 'DOSE_ALREADY_RESOLVED',
  }));
test('late reason and competing claim required', () => {
  assert.throws(() => dosePatch({ ...dose, status: 'MISSED' }, body, 'a', now), {
    code: 'LATE_REASON_REQUIRED',
  });
  assert.throws(
    () =>
      dosePatch(
        { ...dose, claim: { userId: 'b', expiresAt: new Date(+now + 60000) } },
        body,
        'a',
        now,
      ),
    { code: 'DOSE_CLAIMED' },
  );
  assert.equal(dosePatch(dose, body, 'a', now).status, 'TAKEN');
  assert.equal(dose.status, 'SCHEDULED');
});
test('CC-022: canonical payload ordering', () =>
  assert.deepEqual(canonical({ z: 1, a: { y: 2, x: 3 } }), { a: { x: 3, y: 2 }, z: 1 }));
