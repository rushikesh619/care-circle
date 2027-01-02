import assert from 'node:assert/strict';
import test from 'node:test';
import {
  actionLabel,
  checklistLines,
  checklistProgress,
  formErrors,
  handoverActions,
  isOpen,
  primaryAction,
  timeUntil,
  typeLabels,
} from '../src/handover-card-rules.mts';

const me = 'me',
  other = 'someone-else';
const task = (patch = {}) => ({
  createdBy: other,
  assigneeId: null,
  assignmentStatus: 'UNASSIGNED',
  executionStatus: 'NOT_STARTED',
  checklist: [],
  ...patch,
});

test('isOpen: completed and cancelled handovers are closed', () => {
  assert.equal(isOpen(task()), true);
  assert.equal(isOpen(task({ executionStatus: 'IN_PROGRESS' })), true);
  assert.equal(isOpen(task({ executionStatus: 'COMPLETED' })), false);
  assert.equal(isOpen(task({ executionStatus: 'CANCELLED' })), false);
});

test('an assignee accepts first, then works: note, complete, decline', () => {
  const waiting = task({ assigneeId: me, assignmentStatus: 'PENDING_ACCEPTANCE' });
  assert.deepEqual(handoverActions(waiting, me, 'CAREGIVER'), ['accept', 'decline']);
  const accepted = task({ assigneeId: me, assignmentStatus: 'ACCEPTED' });
  assert.deepEqual(handoverActions(accepted, me, 'CAREGIVER'), ['complete', 'note', 'decline']);
  // Someone else's handover offers a caregiver nothing.
  assert.deepEqual(
    handoverActions(task({ assigneeId: other, assignmentStatus: 'ACCEPTED' }), me, 'CAREGIVER'),
    [],
  );
  // A care recipient never acts on a handover, even one assigned to them by an older record.
  assert.deepEqual(handoverActions(accepted, me, 'CARE_RECIPIENT'), []);
});

test('admins and family members assign and edit; cancelling follows who created it', () => {
  assert.deepEqual(handoverActions(task(), me, 'PRIMARY_ADMIN'), ['assign', 'edit', 'cancel']);
  assert.deepEqual(handoverActions(task(), me, 'FAMILY_MEMBER'), ['assign', 'edit']);
  assert.deepEqual(handoverActions(task({ createdBy: me }), me, 'FAMILY_MEMBER'), [
    'assign',
    'edit',
    'cancel',
  ]);
  // A family member who also holds the handover gets both sets, in menu order.
  assert.deepEqual(
    handoverActions(
      task({ createdBy: me, assigneeId: me, assignmentStatus: 'ACCEPTED' }),
      me,
      'FAMILY_MEMBER',
    ),
    ['complete', 'note', 'assign', 'edit', 'decline', 'cancel'],
  );
});

test('a closed handover offers only the admin a correction of a completed outcome', () => {
  const done = task({ assigneeId: me, assignmentStatus: 'ACCEPTED', executionStatus: 'COMPLETED' });
  assert.deepEqual(handoverActions(done, me, 'PRIMARY_ADMIN'), ['correct']);
  assert.deepEqual(handoverActions(done, me, 'FAMILY_MEMBER'), []);
  assert.deepEqual(handoverActions(done, me, 'CAREGIVER'), []);
  const cancelled = task({ createdBy: me, executionStatus: 'CANCELLED' });
  assert.deepEqual(handoverActions(cancelled, me, 'PRIMARY_ADMIN'), []);
});

test('primaryAction: accept, then complete, then assigning an unassigned handover', () => {
  assert.equal(primaryAction(['accept', 'decline'], { assigneeId: me }), 'accept');
  assert.equal(primaryAction(['complete', 'note', 'decline'], { assigneeId: me }), 'complete');
  assert.equal(primaryAction(['assign', 'edit'], { assigneeId: null }), 'assign');
  // Reassigning is not the main thing to do with a handover someone already holds.
  assert.equal(primaryAction(['assign', 'edit'], { assigneeId: other }), null);
  assert.equal(primaryAction(['correct'], { assigneeId: me }), null);
  assert.equal(primaryAction([], { assigneeId: null }), null);
});

test('actionLabel keeps the wording the screen always used', () => {
  assert.equal(actionLabel('assign', { assigneeId: null }), 'Assign');
  assert.equal(actionLabel('assign', { assigneeId: other }), 'Reassign');
  assert.equal(actionLabel('cancel', { assigneeId: null }), 'Cancel task');
  assert.equal(actionLabel('correct', { assigneeId: null }), 'Correct outcome');
  assert.equal(actionLabel('note', { assigneeId: null }), 'Add note');
});

test('checklistProgress counts done items; no checklist has no text', () => {
  assert.deepEqual(checklistProgress([]), { done: 0, total: 0, text: '' });
  assert.deepEqual(checklistProgress([{ isDone: true }, { isDone: false }, { isDone: true }]), {
    done: 2,
    total: 3,
    text: '2 of 3 done',
  });
});

test('timeUntil: minutes, hours and days either way; nothing beyond a week', () => {
  const now = Date.parse('2026-12-25T12:00:00Z');
  const at = (ms) => new Date(now + ms).toISOString();
  assert.equal(timeUntil(at(20000), now), 'now');
  assert.equal(timeUntil(at(-20000), now), 'now');
  assert.equal(timeUntil(at(60000), now), 'in 1 minute');
  assert.equal(timeUntil(at(45 * 60000), now), 'in 45 minutes');
  assert.equal(timeUntil(at(60 * 60000), now), 'in 1 hour');
  assert.equal(timeUntil(at(5 * 3600000), now), 'in 5 hours');
  assert.equal(timeUntil(at(24 * 3600000), now), 'in 1 day');
  assert.equal(timeUntil(at(3 * 86400000), now), 'in 3 days');
  assert.equal(timeUntil(at(7 * 86400000), now), '');
  assert.equal(timeUntil(at(-20 * 60000), now), '20 minutes ago');
  assert.equal(timeUntil(at(-2 * 3600000), now), '2 hours ago');
  assert.equal(timeUntil(at(-6 * 86400000), now), '6 days ago');
  assert.equal(timeUntil(at(-8 * 86400000), now), '');
  assert.equal(timeUntil('not a date', now), '');
});

test('typeLabels cover every handover type', () => {
  assert.deepEqual(typeLabels, {
    APPOINTMENT: 'Appointment',
    ERRAND: 'Errand',
    LAB_TEST: 'Lab test',
  });
});

test('checklistLines: one item per line, trimmed, blanks dropped', () => {
  assert.deepEqual(checklistLines(' Bring reports \n\n  Carry ID\n'), [
    'Bring reports',
    'Carry ID',
  ]);
  assert.deepEqual(checklistLines(''), []);
});

test('formErrors: nothing wrong with a complete form', () => {
  const good = {
    title: 'Clinic visit',
    when: '2026-12-26T09:30',
    facility: '',
    doctor: '',
    address: '',
    map: '',
    checklist: '',
  };
  assert.deepEqual(formErrors(good), {});
  assert.deepEqual(
    formErrors({
      ...good,
      facility: 'Ruby Hall Clinic',
      doctor: 'Dr Rao',
      address: 'Sassoon Road, Pune',
      map: 'https://maps.app.goo.gl/abc',
      checklist: 'One\nTwo',
    }),
    {},
  );
});

test('formErrors: each problem is named at its own field', () => {
  const good = {
    title: 'Clinic visit',
    when: '2026-12-26T09:30',
    facility: '',
    doctor: '',
    address: '',
    map: '',
    checklist: '',
  };
  assert.deepEqual(formErrors({ ...good, when: '' }), { when: 'Choose the date and time.' });
  assert.deepEqual(formErrors({ ...good, title: '   ' }), { title: 'Give the handover a title.' });
  // Details of a place without its name would be dropped by the API.
  for (const field of ['doctor', 'address'])
    assert.deepEqual(Object.keys(formErrors({ ...good, [field]: 'x' })), ['facility']);
  assert.deepEqual(Object.keys(formErrors({ ...good, map: 'https://maps.example/x' })), [
    'facility',
  ]);
  // A pin alone (from "Use where I am now") needs the place's name too.
  assert.deepEqual(Object.keys(formErrors({ ...good, pinned: true })), ['facility']);
  assert.deepEqual(formErrors({ ...good, pinned: true, facility: 'Home' }), {});
  for (const map of [
    'http://maps.example/x',
    'maps.example/x',
    'https://maps.example/a b',
    'javascript:alert(1)',
  ])
    assert.equal(
      formErrors({ ...good, facility: 'Clinic', map }).map,
      'A maps link starts with https:// and has no spaces.',
      map,
    );
  assert.ok(formErrors({ ...good, checklist: Array(101).fill('x').join('\n') }).checklist);
  assert.ok(formErrors({ ...good, checklist: 'x'.repeat(201) }).checklist);
  assert.equal(
    formErrors({ ...good, checklist: Array(100).fill('x'.repeat(200)).join('\n') }).checklist,
    undefined,
  );
});

test('formErrors: a new or changed time must not have passed; an unchanged one is left alone', () => {
  const form = (when, keptWhen) => ({
    title: 'Fictional visit',
    when,
    facility: '',
    doctor: '',
    address: '',
    map: '',
    checklist: '',
    now: new Date(2026, 11, 26, 10, 30),
    keptWhen,
  });
  assert.deepEqual(formErrors(form('2026-12-26T10:30')), {});
  assert.deepEqual(formErrors(form('2027-01-02T09:00')), {});
  assert.equal(formErrors(form('2026-12-25T18:00')).when, 'Choose today or a later date.');
  assert.equal(
    formErrors(form('2026-12-26T09:00')).when,
    'That time has already passed today. Choose a later time.',
  );
  assert.equal(
    formErrors(form('2037-01-01T09:00')).when,
    'Check the year: that date is too far away.',
  );
  // Editing a handover whose time has passed: its other details can still be corrected.
  assert.deepEqual(formErrors(form('2026-12-09T17:30', '2026-12-09T17:30')), {});
  assert.equal(
    formErrors(form('2026-12-09T18:00', '2026-12-09T17:30')).when,
    'Choose today or a later date.',
  );
  // Without a clock the check is not made (the rule needs "now" to mean anything).
  const { now: _now, ...unclocked } = form('2020-01-01T09:00');
  assert.deepEqual(formErrors(unclocked), {});
});
