// What a handover change writes to the notifications collection, and what the inbox may show
// for a stored notification, against an in-memory stand-in for the database: the same filters
// and upserts the Mongo driver would see, without a server.
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { careService } from '../server/care-service.mts';
import {
  inboxEntries,
  notificationSource,
  notificationVisible,
} from '../server/notification-visibility.mts';
import { groupNotifications } from '../src/notification-text.mts';

const id = () => new mongoose.Types.ObjectId();
const same = (a, b) => String(a) === String(b);

function matches(doc, filter) {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    const actual = doc[key];
    if (expected === null) {
      if (actual !== null && actual !== undefined) return false;
    } else if (
      typeof expected === 'object' &&
      !(expected instanceof mongoose.Types.ObjectId) &&
      Array.isArray(expected.$in)
    ) {
      if (!expected.$in.some((v) => actual !== null && actual !== undefined && same(actual, v)))
        return false;
    } else if (actual === undefined || actual === null || !same(actual, expected)) return false;
  }
  return true;
}
function fakeDatabase(seed = {}) {
  const data = Object.fromEntries(
    Object.entries(seed).map(([name, rows]) => [name, rows.map((r) => ({ ...r }))]),
  );
  const rows = (name) => (data[name] ??= []);
  const collection = (name) => ({
    findOne: async (filter) => rows(name).find((r) => matches(r, filter)) ?? null,
    find: (filter) => {
      let out = rows(name).filter((r) => matches(r, filter));
      const cursor = {
        limit(n) {
          out = out.slice(0, n);
          return cursor;
        },
        toArray: async () => out,
      };
      return cursor;
    },
    updateOne: async (filter, update, options = {}) => {
      const found = rows(name).find((r) => matches(r, filter));
      if (found) return { matchedCount: 1, upsertedCount: 0 };
      if (!options.upsert) return { matchedCount: 0, upsertedCount: 0 };
      rows(name).push({ _id: id(), ...filter, ...(update.$setOnInsert ?? {}) });
      return { matchedCount: 0, upsertedCount: 1 };
    },
  });
  return { collection, rows };
}

function circle() {
  const group = id(),
    people = {
      admin: id(),
      admin2: id(),
      family: id(),
      caregiver: id(),
      recipient: id(),
    },
    roles = {
      admin: 'PRIMARY_ADMIN',
      admin2: 'PRIMARY_ADMIN',
      family: 'FAMILY_MEMBER',
      caregiver: 'CAREGIVER',
      recipient: 'CARE_RECIPIENT',
    };
  const memberships = Object.entries(people).map(([name, userId]) => ({
    _id: id(),
    groupId: group,
    userId,
    role: roles[name],
    removedAt: null,
  }));
  const who = (userId) => Object.keys(people).find((name) => same(people[name], userId));
  return { group, people, roles, memberships, who };
}
/** The request context a route passes to the notifier, for the given member. */
const context = (f, actor) => ({
  a: { userId: f.people[actor] },
  g: f.group,
  s: undefined,
  member: { role: f.roles[actor] },
  req: {},
});
const notifier = (db) => careService(null, db, null, null).notifyHandover;
/** "member:TYPE" for every stored notification, sorted. */
const stored = (db, f) =>
  db
    .rows('notifications')
    .map((n) => f.who(n.userId) + ':' + n.type)
    .sort();

test('a self-assigned handover notifies nobody, and a second admin is not told', async () => {
  const f = circle(),
    db = fakeDatabase({ group_memberships: f.memberships, users: [] });
  const task = { _id: id(), createdBy: f.people.admin, assigneeId: f.people.admin, type: 'ERRAND' };
  const notify = notifier(db);
  await notify(context(f, 'admin'), 'TASK_CREATED', task, 1);
  await notify(context(f, 'admin'), 'TASK_ACCEPTED', task, 2);
  await notify(context(f, 'admin'), 'TASK_COMPLETED', task, 3);
  assert.deepEqual(stored(db, f), []);
});

test('each notification records who made the change and who now holds the handover', async () => {
  const f = circle(),
    db = fakeDatabase({ group_memberships: f.memberships, users: [] });
  const task = {
    _id: id(),
    createdBy: f.people.family,
    assigneeId: f.people.caregiver,
    type: 'ERRAND',
  };
  await notifier(db)(context(f, 'family'), 'TASK_CREATED', task, 1);
  assert.deepEqual(stored(db, f), [
    'admin2:TASK_CREATED',
    'admin:TASK_CREATED',
    'caregiver:TASK_ASSIGNED',
  ]);
  for (const n of db.rows('notifications')) {
    assert.ok(same(n.actorId, f.people.family));
    assert.ok(same(n.subjectId, f.people.caregiver));
    assert.ok(same(n.sourceId, task._id));
    assert.ok(same(n.groupId, f.group));
    assert.equal(n.state, 'UNREAD');
    assert.equal(n.priority, 'NORMAL');
    assert.equal(n.deliveryState, 'PENDING');
    assert.equal(n.dedupeKey, n.type + ':' + String(task._id) + ':1');
  }
});

test("a caregiver's update reaches family and admins once, even when the request is repeated", async () => {
  const f = circle(),
    db = fakeDatabase({ group_memberships: f.memberships, users: [] });
  const task = {
    _id: id(),
    createdBy: f.people.family,
    assigneeId: f.people.caregiver,
    type: 'APPOINTMENT',
  };
  const notify = notifier(db);
  await notify(context(f, 'caregiver'), 'TASK_NOTE_ADDED', task, 7);
  await notify(context(f, 'caregiver'), 'TASK_NOTE_ADDED', task, 7);
  assert.deepEqual(stored(db, f), [
    'admin2:TASK_NOTE_ADDED',
    'admin:TASK_NOTE_ADDED',
    'family:TASK_NOTE_ADDED',
  ]);
  // A note carries no subject: only assignments name who holds the handover.
  assert.equal(
    db.rows('notifications').some((n) => n.subjectId !== undefined),
    false,
  );
});

test('the care recipient hears about a cancelled visit, and about everything once opted in', async () => {
  const f = circle(),
    visit = {
      _id: id(),
      createdBy: f.people.family,
      assigneeId: f.people.caregiver,
      type: 'APPOINTMENT',
    };
  const quiet = fakeDatabase({
    group_memberships: f.memberships,
    users: [{ _id: f.people.recipient }],
  });
  await notifier(quiet)(context(f, 'caregiver'), 'TASK_ACCEPTED', visit, 2);
  await notifier(quiet)(context(f, 'admin'), 'TASK_CANCELLED', visit, 3);
  assert.deepEqual(
    stored(quiet, f).filter((x) => x.startsWith('recipient:')),
    ['recipient:TASK_CANCELLED'],
  );
  const optedIn = fakeDatabase({
    group_memberships: f.memberships,
    users: [{ _id: f.people.recipient, notificationPreferences: { allUpdates: true } }],
  });
  await notifier(optedIn)(context(f, 'caregiver'), 'TASK_ACCEPTED', visit, 2);
  assert.equal(stored(optedIn, f).includes('recipient:TASK_ACCEPTED'), true);
});

test('a member who has left the circle is not notified', async () => {
  const f = circle(),
    memberships = f.memberships.map((m) =>
      same(m.userId, f.people.family) ? { ...m, removedAt: new Date() } : m,
    ),
    db = fakeDatabase({ group_memberships: memberships, users: [] });
  const task = {
    _id: id(),
    createdBy: f.people.family,
    assigneeId: f.people.caregiver,
    type: 'ERRAND',
  };
  await notifier(db)(context(f, 'caregiver'), 'TASK_COMPLETED', task, 4);
  assert.deepEqual(stored(db, f), ['admin2:TASK_COMPLETED', 'admin:TASK_COMPLETED']);
});

test('a handover notification shows its title only to someone who may read the handover', async () => {
  const f = circle(),
    task = {
      _id: id(),
      groupId: f.group,
      title: 'Fictional clinic visit',
      createdBy: f.people.family,
      assigneeId: f.people.caregiver,
    },
    db = fakeDatabase({ tasks: [task] });
  const about = (member, type = 'TASK_ACCEPTED') =>
    notificationSource(
      db,
      { userId: f.people[member], groupId: f.group, sourceId: task._id, type },
      { userId: f.people[member], role: f.roles[member] },
    );
  assert.deepEqual(await about('admin'), { type: 'TASK', title: 'Fictional clinic visit' });
  assert.deepEqual(await about('caregiver'), { type: 'TASK', title: 'Fictional clinic visit' });
  assert.deepEqual(await about('recipient', 'TASK_CANCELLED'), {
    type: 'TASK',
    title: 'Fictional clinic visit',
  });
  // Reassigned away from the caregiver: the handover and its notifications are gone for them.
  db.rows('tasks')[0].assigneeId = f.people.family;
  assert.equal(await about('caregiver'), null);
  // Somebody else's notification is never visible, whatever the role.
  assert.equal(
    await notificationSource(
      db,
      { userId: f.people.family, groupId: f.group, sourceId: task._id, type: 'TASK_ACCEPTED' },
      { userId: f.people.admin, role: 'PRIMARY_ADMIN' },
    ),
    null,
  );
  // A handover that no longer exists hides its notifications.
  assert.equal(
    await notificationVisible(
      db,
      { userId: f.people.admin, groupId: f.group, sourceId: id(), type: 'TASK_ACCEPTED' },
      { userId: f.people.admin, role: 'PRIMARY_ADMIN' },
    ),
    false,
  );
});

test('a join request is shown to admins only, and only while it waits for a decision', async () => {
  const f = circle(),
    applicant = {
      _id: id(),
      name: 'Fictional applicant',
      emailVerifiedAt: new Date(),
      synthetic: true,
    },
    request = {
      _id: id(),
      groupId: f.group,
      userId: applicant._id,
      status: 'PENDING_APPROVAL',
    },
    db = fakeDatabase({ invite_redemptions: [request], users: [applicant] });
  const about = (member) =>
    notificationSource(
      db,
      { userId: f.people[member], groupId: f.group, sourceId: request._id, type: 'JOIN_REQUEST' },
      { userId: f.people[member], role: f.roles[member] },
    );
  assert.deepEqual(await about('admin'), {
    type: 'JOIN_REQUEST',
    applicantName: 'Fictional applicant',
  });
  assert.equal(await about('family'), null);
  // An account that is disabled or not verified is not named; the request still shows.
  const account = db.rows('users')[0];
  account.disabledAt = new Date();
  assert.deepEqual(await about('admin'), { type: 'JOIN_REQUEST' });
  account.disabledAt = null;
  account.emailVerifiedAt = null;
  assert.deepEqual(await about('admin'), { type: 'JOIN_REQUEST' });
  db.rows('invite_redemptions')[0].status = 'APPROVED';
  assert.equal(await about('admin'), null);
});

test('dose notifications are never identified, and unknown types stay hidden', async () => {
  const f = circle(),
    dose = { _id: id(), groupId: f.group },
    db = fakeDatabase({ medication_logs: [dose] });
  const about = (member, type) =>
    notificationSource(
      db,
      { userId: f.people[member], groupId: f.group, sourceId: dose._id, type },
      { userId: f.people[member], role: f.roles[member] },
    );
  assert.deepEqual(await about('admin', 'DOSE_MISSED_ALERT'), { type: 'DOSE' });
  assert.equal(await about('caregiver', 'DOSE_MISSED_ALERT'), null);
  assert.equal(await about('admin', 'SOMETHING_NEW'), null);
});

test('the unread count is the number of inbox entries: updates on one handover count once', () => {
  const visit = id(),
    errand = id(),
    row = (type, sourceId = id()) => ({ n: { sourceId }, source: { type } });
  assert.equal(inboxEntries([]), 0);
  // Four dose alerts and two updates on one handover are five entries, as the list shows them.
  const rows = [
    row('DOSE'),
    row('DOSE'),
    row('DOSE'),
    row('DOSE'),
    row('TASK', visit),
    row('TASK', visit),
  ];
  assert.equal(inboxEntries(rows), 5);
  // Another handover is another entry; doses and join requests are never merged, even when two
  // rows point at the same record.
  const dose = id(),
    request = id();
  assert.equal(
    inboxEntries([
      ...rows,
      row('TASK', errand),
      row('DOSE', dose),
      row('DOSE', dose),
      row('JOIN_REQUEST', request),
      row('JOIN_REQUEST', request),
    ]),
    10,
  );
  // The same answer as the grouping the bell and the Notifications page draw.
  const listed = rows.map(({ n, source }, i) => ({
    id: String(i),
    type: source.type === 'TASK' ? 'TASK_NOTE_ADDED' : 'DOSE_MISSED_ALERT',
    state: 'UNREAD',
    createdAt: new Date().toISOString(),
    sourceType: source.type,
    ...(source.type === 'TASK' ? { sourceId: String(n.sourceId) } : {}),
  }));
  assert.equal(groupNotifications(listed).length, inboxEntries(rows));
});
