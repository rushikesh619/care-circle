import test from 'node:test';
import assert from 'node:assert/strict';
import { currentReminder, reminderDue } from '../server/dose-reminders.mts';
import { keyedHash, resetCodeHash } from '../server/identity.mts';

const at = new Date('2030-01-03T12:00:00Z');
const dose = {
  medicationId: 'med',
  groupId: 'group',
  doseType: 'SCHEDULED',
  status: 'SCHEDULED',
  activeSlot: true,
  scheduleVersion: 1,
  scheduledAt: at,
  reminderState: 'PENDING',
};
const regimen = { _id: 'med', groupId: 'group', isActive: true, scheduleVersion: 1 };

test('dose reminder is due only from scheduled time until the unconfirmed deadline', () => {
  assert.equal(reminderDue(dose, regimen, new Date(+at - 1)), false);
  assert.equal(reminderDue(dose, regimen, at), true);
  assert.equal(reminderDue(dose, regimen, new Date(+at + 45 * 60000 - 1)), true);
  assert.equal(reminderDue(dose, regimen, new Date(+at + 45 * 60000)), false);
  assert.equal(reminderDue({ ...dose, reminderState: 'SENT' }, regimen, at), false);
});

test('resolved, PRN, stopped, superseded and cross-group reminders fail closed', () => {
  for (const status of ['TAKEN', 'SKIPPED', 'MISSED', 'CANCELLED']) {
    assert.equal(currentReminder({ ...dose, status }, regimen), false);
  }
  assert.equal(currentReminder({ ...dose, doseType: 'PRN' }, regimen), false);
  assert.equal(currentReminder({ ...dose, activeSlot: false }, regimen), false);
  assert.equal(currentReminder(dose, { ...regimen, isActive: false }), false);
  assert.equal(currentReminder(dose, { ...regimen, groupId: 'other' }), false);
  assert.equal(currentReminder(dose, null), false);
});

test('a dose an edit left alone is still reminded of', () => {
  assert.equal(reminderDue(dose, { ...regimen, scheduleVersion: 2 }, at), true);
});

test('password reset challenge hashes are bound to purpose, account and code', () => {
  const key = 'synthetic-test-key';
  const email = 'qa@example.test';
  const code = '12345678';
  const reset = resetCodeHash(key, email, code);
  assert.equal(reset, resetCodeHash(key, email, code));
  assert.notEqual(reset, keyedHash(key, email + ':' + code));
  assert.notEqual(reset, resetCodeHash(key, 'other@example.test', code));
  assert.notEqual(reset, resetCodeHash(key, email, '87654321'));
});
