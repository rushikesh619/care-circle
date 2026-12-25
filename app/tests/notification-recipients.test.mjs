import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attendedByRecipient,
  handoverRecipients,
  rolesAbove,
  wantsAllUpdates,
} from '../server/notification-recipients.mts';

const members = [
  { userId: 'admin', role: 'PRIMARY_ADMIN' },
  { userId: 'admin2', role: 'PRIMARY_ADMIN' },
  { userId: 'family', role: 'FAMILY_MEMBER' },
  { userId: 'family2', role: 'FAMILY_MEMBER' },
  { userId: 'caregiver', role: 'CAREGIVER' },
  { userId: 'caregiver2', role: 'CAREGIVER' },
  { userId: 'recipient', role: 'CARE_RECIPIENT' },
];
const visit = { createdBy: 'family', assigneeId: 'caregiver', type: 'APPOINTMENT' };
/** "user:TYPE" for every recipient, sorted, so a whole outcome reads as one assertion. */
const told = (change, list = members) =>
  handoverRecipients(change, list)
    .map((r) => r.userId + ':' + r.type)
    .sort();

test('the hierarchy: caregiver above is family and admins, family above is admins, admin none', () => {
  assert.deepEqual(rolesAbove('CAREGIVER'), ['PRIMARY_ADMIN', 'FAMILY_MEMBER']);
  assert.deepEqual(rolesAbove('FAMILY_MEMBER'), ['PRIMARY_ADMIN']);
  assert.deepEqual(rolesAbove('PRIMARY_ADMIN'), []);
  // A care recipient or an unknown role counts as the lowest level.
  assert.deepEqual(rolesAbove('CARE_RECIPIENT'), ['PRIMARY_ADMIN', 'FAMILY_MEMBER']);
  assert.deepEqual(rolesAbove(undefined), ['PRIMARY_ADMIN', 'FAMILY_MEMBER']);
});

test("a caregiver's change reaches every family member and admin, never the caregiver", () => {
  for (const type of ['TASK_ACCEPTED', 'TASK_NOTE_ADDED', 'TASK_COMPLETED'])
    assert.deepEqual(told({ type, actorId: 'caregiver', task: visit }), [
      'admin2:' + type,
      'admin:' + type,
      'family2:' + type,
      'family:' + type,
    ]);
});

test("a family member's change reaches the admins, plus the creator and the assignee", () => {
  // family2 (same level, not involved) hears nothing; the creator and the assignee do.
  assert.deepEqual(told({ type: 'TASK_CANCELLED', actorId: 'family2', task: visit }), [
    'admin2:TASK_CANCELLED',
    'admin:TASK_CANCELLED',
    'caregiver:TASK_CANCELLED',
    'family:TASK_CANCELLED',
    'recipient:TASK_CANCELLED',
  ]);
  assert.deepEqual(
    told({
      type: 'TASK_RESCHEDULED',
      actorId: 'family',
      task: { ...visit, type: 'ERRAND' },
    }),
    ['admin2:TASK_RESCHEDULED', 'admin:TASK_RESCHEDULED', 'caregiver:TASK_RESCHEDULED'],
  );
});

test("an admin's change reaches only the creator and the assignee", () => {
  assert.deepEqual(told({ type: 'TASK_CORRECTED', actorId: 'admin', task: visit }), [
    'caregiver:TASK_CORRECTED',
    'family:TASK_CORRECTED',
  ]);
  // A second admin is the same level and is not told.
  assert.equal(
    told({ type: 'TASK_CORRECTED', actorId: 'admin', task: visit }).some((x) =>
      x.startsWith('admin2:'),
    ),
    false,
  );
});

test('nobody is told about their own action, even as creator and assignee', () => {
  const own = { createdBy: 'admin', assigneeId: 'admin', type: 'ERRAND' };
  assert.deepEqual(told({ type: 'TASK_CREATED', actorId: 'admin', task: own }), []);
  assert.deepEqual(told({ type: 'TASK_ACCEPTED', actorId: 'admin', task: own }), []);
  assert.deepEqual(told({ type: 'TASK_COMPLETED', actorId: 'admin', task: own }), []);
});

test('creating with an assignee tells the assignee it is theirs and the levels above it exists', () => {
  assert.deepEqual(told({ type: 'TASK_CREATED', actorId: 'family', task: visit }), [
    'admin2:TASK_CREATED',
    'admin:TASK_CREATED',
    'caregiver:TASK_ASSIGNED',
  ]);
  assert.deepEqual(
    told({
      type: 'TASK_CREATED',
      actorId: 'family',
      task: { ...visit, assigneeId: null },
    }),
    ['admin2:TASK_CREATED', 'admin:TASK_CREATED'],
  );
});

test('a reassignment tells the new holder, the previous holder and the levels above', () => {
  assert.deepEqual(
    told({
      type: 'TASK_ASSIGNED',
      actorId: 'family',
      task: { createdBy: 'family', assigneeId: 'caregiver2', type: 'ERRAND' },
      previousAssigneeId: 'family2',
    }),
    [
      'admin2:TASK_ASSIGNED',
      'admin:TASK_ASSIGNED',
      'caregiver2:TASK_ASSIGNED',
      'family2:TASK_UNASSIGNED',
    ],
  );
});

test('a caregiver is told only about a handover assigned to them', () => {
  // The caregiver who lost the handover can no longer read it and is not told.
  const change = {
    type: 'TASK_ASSIGNED',
    actorId: 'admin',
    task: { createdBy: 'admin', assigneeId: 'caregiver2', type: 'ERRAND' },
    previousAssigneeId: 'caregiver',
  };
  assert.deepEqual(told(change), ['caregiver2:TASK_ASSIGNED']);
  assert.equal(
    told({ type: 'TASK_NOTE_ADDED', actorId: 'family', task: visit }).includes(
      'caregiver2:TASK_NOTE_ADDED',
    ),
    false,
  );
});

test('the care recipient hears only about cancelled or moved visits they attend', () => {
  const recipientTold = (type, task = visit, list = members) =>
    told({ type, actorId: 'family', task }, list).some((x) => x.startsWith('recipient:'));
  assert.equal(recipientTold('TASK_CANCELLED'), true);
  assert.equal(recipientTold('TASK_RESCHEDULED', { ...visit, type: 'LAB_TEST' }), true);
  // An errand is run for them, not attended by them.
  assert.equal(recipientTold('TASK_CANCELLED', { ...visit, type: 'ERRAND' }), false);
  for (const type of [
    'TASK_CREATED',
    'TASK_ASSIGNED',
    'TASK_ACCEPTED',
    'TASK_DECLINED',
    'TASK_NOTE_ADDED',
    'TASK_COMPLETED',
    'TASK_CORRECTED',
    'TASK_UNASSIGNED',
  ])
    assert.equal(recipientTold(type), false, type);
  assert.equal(attendedByRecipient('APPOINTMENT'), true);
  assert.equal(attendedByRecipient('ERRAND'), false);
  assert.equal(attendedByRecipient(undefined), false);
});

test('"Tell me about all updates" gives the care recipient every handover update', () => {
  const optedIn = members.map((m) =>
    m.role === 'CARE_RECIPIENT' ? { ...m, allUpdates: true } : m,
  );
  for (const type of ['TASK_CREATED', 'TASK_NOTE_ADDED', 'TASK_COMPLETED'])
    assert.equal(
      told({ type, actorId: 'family', task: { ...visit, type: 'ERRAND' } }, optedIn).includes(
        'recipient:' + type,
      ),
      true,
      type,
    );
  // The choice is the care recipient's only: it does not widen anyone else's notifications.
  const caregiverOptedIn = members.map((m) =>
    m.userId === 'caregiver2' ? { ...m, allUpdates: true } : m,
  );
  assert.equal(
    told({ type: 'TASK_NOTE_ADDED', actorId: 'family', task: visit }, caregiverOptedIn).some((x) =>
      x.startsWith('caregiver2:'),
    ),
    false,
  );
  assert.equal(wantsAllUpdates({ allUpdates: true }), true);
  assert.equal(wantsAllUpdates({ allUpdates: 'yes' }), false);
  assert.equal(wantsAllUpdates({ emailEnabled: true }), false);
  assert.equal(wantsAllUpdates(null), false);
  assert.equal(wantsAllUpdates(undefined), false);
});

test('a handover released by a departing member follows the role of whoever caused it', () => {
  const remaining = members.filter((m) => m.userId !== 'caregiver');
  const released = { createdBy: 'family', assigneeId: null, type: 'APPOINTMENT' };
  // The caregiver left: they are no longer a member, so their role is passed in.
  assert.deepEqual(
    told(
      { type: 'TASK_UNASSIGNED', actorId: 'caregiver', actorRole: 'CAREGIVER', task: released },
      remaining,
    ),
    [
      'admin2:TASK_UNASSIGNED',
      'admin:TASK_UNASSIGNED',
      'family2:TASK_UNASSIGNED',
      'family:TASK_UNASSIGNED',
    ],
  );
  // An admin removed them: only the handover's creator is told.
  assert.deepEqual(told({ type: 'TASK_UNASSIGNED', actorId: 'admin', task: released }, remaining), [
    'family:TASK_UNASSIGNED',
  ]);
});

test('each member is listed once, and an unknown role is told nothing', () => {
  const doubled = [...members, { userId: 'family', role: 'FAMILY_MEMBER' }];
  const result = handoverRecipients(
    { type: 'TASK_ACCEPTED', actorId: 'caregiver', task: visit },
    doubled,
  );
  assert.equal(result.filter((r) => r.userId === 'family').length, 1);
  assert.deepEqual(
    told({ type: 'TASK_ACCEPTED', actorId: 'caregiver', task: visit }, [
      { userId: 'guest', role: 'OBSERVER' },
    ]),
    [],
  );
});
