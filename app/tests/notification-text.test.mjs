import test from 'node:test';
import assert from 'node:assert/strict';
import {
  groupNotifications,
  notificationInitial,
  notificationLabels,
  notificationTarget,
  notificationText,
  timeAgo,
  unreadBadge,
  unreadLabel,
} from '../src/notification-text.mts';

const me = 'me00000000000000000000aa';
const base = { id: 'n1', state: 'UNREAD', sourceType: 'TASK', sourceId: 'task1' };
const say = (n) => notificationText({ ...base, ...n }, me).title;

test('a named actor makes a sentence about the handover', () => {
  const t = { actorName: 'Asha', sourceTitle: 'Cardiology appointment' };
  assert.equal(say({ ...t, type: 'TASK_ACCEPTED' }), 'Asha accepted “Cardiology appointment”');
  assert.equal(say({ ...t, type: 'TASK_DECLINED' }), 'Asha declined “Cardiology appointment”');
  assert.equal(
    say({ ...t, type: 'TASK_NOTE_ADDED' }),
    'Asha added a note to “Cardiology appointment”',
  );
  assert.equal(say({ ...t, type: 'TASK_COMPLETED' }), 'Asha completed “Cardiology appointment”');
  assert.equal(
    say({ ...t, type: 'TASK_CORRECTED' }),
    'Asha corrected the outcome of “Cardiology appointment”',
  );
  assert.equal(say({ ...t, type: 'TASK_CANCELLED' }), 'Asha cancelled “Cardiology appointment”');
  assert.equal(
    say({ ...t, type: 'TASK_RESCHEDULED' }),
    'Asha changed the time of “Cardiology appointment”',
  );
  // Without a readable title the sentence still says what happened.
  assert.equal(say({ type: 'TASK_ACCEPTED', actorName: 'Asha' }), 'Asha accepted a handover');
});

test('assignments say who now holds the handover, and "you" for the signed-in account', () => {
  const t = { actorName: 'Asha', sourceTitle: 'Lab test' };
  assert.equal(
    say({ ...t, type: 'TASK_ASSIGNED', subjectId: me, subjectName: 'Me' }),
    'Asha assigned you “Lab test”',
  );
  assert.equal(
    say({ ...t, type: 'TASK_ASSIGNED', subjectId: 'other', subjectName: 'Sunita' }),
    'Asha assigned “Lab test” to Sunita',
  );
  assert.equal(say({ ...t, type: 'TASK_ASSIGNED' }), 'Asha assigned “Lab test”');
  assert.equal(
    say({ ...t, type: 'TASK_CREATED', subjectId: 'other', subjectName: 'Sunita' }),
    'Asha created “Lab test” and assigned it to Sunita',
  );
  assert.equal(say({ ...t, type: 'TASK_CREATED' }), 'Asha created “Lab test”');
  assert.equal(
    say({ ...t, type: 'TASK_UNASSIGNED', subjectId: 'other', subjectName: 'Sunita' }),
    'Asha reassigned “Lab test” to Sunita',
  );
  assert.equal(
    say({ ...t, type: 'TASK_UNASSIGNED' }),
    '“Lab test” is unassigned again after a change by Asha',
  );
});

test('reminders, alerts and records with nobody to name keep a plain label', () => {
  assert.deepEqual(notificationText({ ...base, type: 'TASK_OVERDUE' }, me), {
    title: 'Handover overdue',
  });
  assert.deepEqual(
    notificationText({ ...base, type: 'TASK_REMINDER_24H', sourceTitle: 'Dental visit' }, me),
    { title: 'Handover reminder: 24-hour window', detail: 'Dental visit' },
  );
  // An older record with no actor does not claim who did it.
  assert.deepEqual(notificationText({ ...base, type: 'TASK_ASSIGNED', sourceTitle: 'X' }, me), {
    title: 'Handover assigned',
    detail: 'X',
  });
  assert.equal(
    say({ type: 'DOSE_REMINDER', sourceType: 'DOSE' }),
    notificationLabels.DOSE_REMINDER,
  );
  assert.equal(
    say({ type: 'JOIN_REQUEST', sourceType: 'JOIN_REQUEST' }),
    'Request to join this care circle',
  );
  assert.deepEqual(
    notificationText(
      {
        id: 'n',
        state: 'UNREAD',
        type: 'JOIN_REQUEST',
        sourceType: 'JOIN_REQUEST',
        actorName: 'Asha',
      },
      me,
    ),
    { title: 'Asha asked to join this care circle' },
  );
  // A type this build does not know is shown readably, never as a sentence.
  assert.equal(say({ type: 'TASK_ARCHIVED', actorName: 'Asha' }), 'TASK ARCHIVED');
  assert.equal(say({ type: 'SOMETHING_NEW' }), 'SOMETHING NEW');
});

test('opening a notification leads to its record', () => {
  assert.deepEqual(notificationTarget({ ...base, type: 'TASK_ACCEPTED' }), {
    tab: 'Handovers',
    taskId: 'task1',
    action: 'Open handover',
  });
  assert.deepEqual(
    notificationTarget({ id: 'n', state: 'READ', type: 'DOSE_MISSED_ALERT', sourceType: 'DOSE' }),
    { tab: 'Medications', action: 'Open medications' },
  );
  assert.deepEqual(
    notificationTarget({
      id: 'n',
      state: 'READ',
      type: 'JOIN_REQUEST',
      sourceType: 'JOIN_REQUEST',
    }),
    { tab: 'Team', action: 'Review in Team' },
  );
  // A response without source details still routes by the notification type.
  assert.deepEqual(notificationTarget({ id: 'n', state: 'READ', type: 'TASK_OVERDUE' }), {
    tab: 'Handovers',
    action: 'Open handovers',
  });
  assert.deepEqual(notificationTarget({ id: 'n', state: 'READ', type: 'DOSE_REMINDER' }), {
    tab: 'Medications',
    action: 'Open medications',
  });
  assert.deepEqual(notificationTarget({ id: 'n', state: 'READ', type: 'JOIN_REQUEST' }), {
    tab: 'Team',
    action: 'Review in Team',
  });
  assert.equal(notificationTarget({ id: 'n', state: 'READ', type: 'SOMETHING_NEW' }), null);
});

test('the unread badge shows nothing at zero and stops counting at nine', () => {
  assert.equal(unreadBadge(0), '');
  assert.equal(unreadBadge(-1), '');
  assert.equal(unreadBadge(Number.NaN), '');
  assert.equal(unreadBadge(1), '1');
  assert.equal(unreadBadge(9), '9');
  assert.equal(unreadBadge(10), '9+');
  assert.equal(unreadBadge(50), '9+');
  assert.equal(unreadLabel(1), '1 unread notification');
  assert.equal(unreadLabel(4), '4 unread notifications');
  assert.equal(unreadLabel(12), '9+ unread notifications');
});

test('updates on the same handover collapse into one entry, in list order', () => {
  const items = [
    { ...base, id: 'a', type: 'TASK_COMPLETED' },
    { id: 'b', state: 'READ', type: 'DOSE_REMINDER', sourceType: 'DOSE', sourceId: 'dose1' },
    { ...base, id: 'c', type: 'TASK_NOTE_ADDED' },
    { ...base, id: 'd', type: 'TASK_ACCEPTED', sourceId: 'task2' },
    { id: 'e', state: 'READ', type: 'DOSE_REMINDER', sourceType: 'DOSE', sourceId: 'dose1' },
    { ...base, id: 'f', type: 'TASK_ASSIGNED' },
    { id: 'g', state: 'UNREAD', type: 'TASK_OVERDUE' },
  ];
  const shape = groupNotifications(items).map((g) => [g.head.id, g.earlier.map((x) => x.id)]);
  assert.deepEqual(shape, [
    ['a', ['c', 'f']],
    // Doses are never grouped: each reminder is about its own dose time.
    ['b', []],
    ['d', []],
    ['e', []],
    // Without a source id there is nothing to group by.
    ['g', []],
  ]);
  assert.deepEqual(groupNotifications([]), []);
});

test('the avatar letter comes from the actor, and is empty when nobody is named', () => {
  assert.equal(notificationInitial({ ...base, type: 'TASK_ACCEPTED', actorName: ' asha ' }), 'A');
  assert.equal(notificationInitial({ ...base, type: 'TASK_OVERDUE' }), '');
});

test('relative times read naturally and give way to the date after a week', () => {
  const now = Date.parse('2026-12-25T12:00:00.000Z');
  const at = (ms) => new Date(now - ms).toISOString();
  assert.equal(timeAgo(at(20000), now), 'just now');
  assert.equal(timeAgo(at(60000), now), '1 minute ago');
  assert.equal(timeAgo(at(59 * 60000), now), '59 minutes ago');
  assert.equal(timeAgo(at(3600000), now), '1 hour ago');
  assert.equal(timeAgo(at(23 * 3600000), now), '23 hours ago');
  assert.equal(timeAgo(at(24 * 3600000), now), 'yesterday');
  assert.equal(timeAgo(at(3 * 86400000), now), '3 days ago');
  assert.equal(timeAgo(at(7 * 86400000), now), '');
  // A clock that is slightly behind never shows a negative age.
  assert.equal(timeAgo(at(-5000), now), 'just now');
  assert.equal(timeAgo('not a date', now), '');
});
