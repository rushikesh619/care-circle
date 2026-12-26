import test from 'node:test';
import assert from 'node:assert/strict';
import { handoverAlerts, alertAudience, alertVisible } from '../server/handover-alerts.mts';

const hour = 3600000;
const scheduledAt = new Date('2030-01-03T12:00:00Z');
const at = (offset) => new Date(+scheduledAt + offset * hour);
const task = {
  _id: 'task',
  groupId: 'group',
  createdBy: 'creator',
  assigneeId: 'assignee',
  assignmentStatus: 'PENDING_ACCEPTANCE',
  executionStatus: 'NOT_STARTED',
  assignmentVersion: 1,
  scheduleVersion: 1,
  scheduledAt,
  assignedAt: at(-30),
};
const accepted = {
  ...task,
  assignmentStatus: 'ACCEPTED',
  reminderEligibleFrom: at(-30),
};
const kinds = (t, time) => handoverAlerts(t, time).map((a) => a.type);
const admin = { userId: 'admin', role: 'PRIMARY_ADMIN' };
const creator = { userId: 'creator', role: 'FAMILY_MEMBER' };
const assignee = { userId: 'assignee', role: 'CAREGIVER' };
const other = { userId: 'other', role: 'CAREGIVER' };

test('SLA uses earlier of six hours after assignment or one hour before task', () => {
  assert.deepEqual(kinds(task, at(-24.01)), []);
  assert.deepEqual(kinds(task, at(-24)), ['TASK_SLA_ESCALATED']);
  assert.deepEqual(kinds({ ...task, assignedAt: at(-0.5) }, at(-0.5)), ['TASK_SLA_ESCALATED']);
  assert.deepEqual(kinds(accepted, at(-24)), ['TASK_REMINDER_24H']);
});

test('accepted reminders respect windows, acceptance and rescheduling time', () => {
  assert.deepEqual(kinds(accepted, at(-25)), []);
  assert.deepEqual(kinds(accepted, at(-24)), ['TASK_REMINDER_24H']);
  assert.deepEqual(kinds(accepted, at(-2)), ['TASK_REMINDER_2H']);
  assert.deepEqual(kinds(accepted, at(0)), []);
  assert.deepEqual(kinds({ ...accepted, reminderEligibleFrom: at(-3) }, at(-3)), []);
  assert.deepEqual(kinds({ ...accepted, reminderEligibleFrom: at(-1) }, at(-1)), []);
  assert.deepEqual(kinds({ ...accepted, reminderEligibleFrom: undefined }, at(-2)), []);
});

test('overdue begins at two hours and does not change the task', () => {
  assert.deepEqual(kinds(accepted, at(1.99)), []);
  assert.deepEqual(kinds(accepted, at(2)), ['TASK_OVERDUE']);
  assert.equal(accepted.executionStatus, 'NOT_STARTED');
  for (const executionStatus of ['COMPLETED', 'CANCELLED']) {
    assert.deepEqual(kinds({ ...task, executionStatus }, at(3)), []);
  }
});

test('durable alert keys stay stable on retries and distinguish relevant revisions', () => {
  const first = handoverAlerts(task, at(-24))[0].key;
  assert.equal(handoverAlerts(task, at(-23))[0].key, first);
  assert.notEqual(handoverAlerts({ ...task, assignmentVersion: 2 }, at(-23))[0].key, first);
  assert.notEqual(handoverAlerts({ ...task, scheduleVersion: 2 }, at(-23))[0].key, first);
  const overdue = handoverAlerts(accepted, at(2))[0].key;
  assert.equal(handoverAlerts({ ...accepted, assignmentVersion: 2 }, at(3))[0].key, overdue);
  assert.notEqual(handoverAlerts({ ...accepted, scheduleVersion: 2 }, at(3))[0].key, overdue);
});

test('alert audiences enforce creator, admin and current assignee restrictions', () => {
  assert.equal(alertAudience('TASK_SLA_ESCALATED', task, admin), true);
  assert.equal(alertAudience('TASK_SLA_ESCALATED', task, creator), true);
  assert.equal(alertAudience('TASK_SLA_ESCALATED', task, assignee), false);
  assert.equal(alertAudience('TASK_REMINDER_2H', accepted, assignee), true);
  assert.equal(alertAudience('TASK_REMINDER_2H', accepted, other), false);
  assert.equal(alertAudience('TASK_OVERDUE', accepted, assignee), true);
  assert.equal(
    alertAudience('TASK_OVERDUE', accepted, { ...assignee, role: 'CARE_RECIPIENT' }),
    false,
  );
});

test('stale or no longer authorized alerts fail closed at inbox read', () => {
  const alert = handoverAlerts(accepted, at(-2))[0];
  assert.equal(alertVisible(alert, accepted, assignee), true);
  assert.equal(alertVisible(alert, accepted, other), false);
  assert.equal(alertVisible(alert, { ...accepted, assignmentVersion: 2 }, assignee), false);
  assert.equal(alertVisible(alert, { ...accepted, scheduleVersion: 2 }, assignee), false);
  assert.equal(alertVisible(alert, { ...accepted, executionStatus: 'COMPLETED' }, assignee), false);
  const sla = handoverAlerts(task, at(-24))[0];
  assert.equal(alertVisible(sla, task, admin), true);
  assert.equal(alertVisible(sla, accepted, admin), false);
});

test('the care recipient is reminded of visits they attend, and never alerted', () => {
  const recipient = { userId: 'recipient', role: 'CARE_RECIPIENT' };
  const visit = { ...accepted, type: 'APPOINTMENT' };
  for (const type of ['TASK_REMINDER_24H', 'TASK_REMINDER_2H']) {
    assert.equal(alertAudience(type, visit, recipient), true, type);
    assert.equal(alertAudience(type, { ...accepted, type: 'LAB_TEST' }, recipient), true, type);
    // An errand is run for them: only whoever is taking it is reminded.
    assert.equal(alertAudience(type, { ...accepted, type: 'ERRAND' }, recipient), false, type);
    assert.equal(alertAudience(type, accepted, recipient), false, type);
    assert.equal(alertAudience(type, visit, assignee), true, type);
    assert.equal(alertAudience(type, visit, admin), false, type);
  }
  for (const type of ['TASK_SLA_ESCALATED', 'TASK_OVERDUE'])
    assert.equal(alertAudience(type, visit, recipient), false, type);
  const reminder = { type: 'TASK_REMINDER_24H', scheduleVersion: 1, assignmentVersion: 1 };
  assert.equal(alertVisible(reminder, visit, recipient), true);
  // A reminder for an earlier schedule is no longer current for anyone.
  assert.equal(alertVisible({ ...reminder, scheduleVersion: 0 }, visit, recipient), false);
});
