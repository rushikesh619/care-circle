// Fulfilment operations against an in-memory stand-in for the audited database: the same
// filters, updates and ordering the Mongo driver would see, without a server.
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import {
  buildExport,
  rejectRequest,
  resolveRequest,
  reviewRequest,
  softDeleteAccount,
  withdrawConsent,
} from '../server/privacy-fulfilment.mts';
import { output } from '../server/contracts.mts';

const id = () => new mongoose.Types.ObjectId();
const same = (a, b) =>
  a instanceof Date || b instanceof Date ? +a === +b : String(a) === String(b);

function matches(doc, filter) {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    if (key === '$or') {
      if (!expected.some((f) => matches(doc, f))) return false;
      continue;
    }
    const actual = doc[key];
    if (expected !== null && typeof expected === 'object' && !Array.isArray(expected)) {
      if (expected instanceof Date || expected instanceof mongoose.Types.ObjectId) {
        if (actual === undefined || actual === null || !same(actual, expected)) return false;
        continue;
      }
      for (const [op, value] of Object.entries(expected)) {
        if (
          op === '$in' &&
          !value.some((v) => actual !== null && actual !== undefined && same(actual, v))
        )
          return false;
        if (
          op === '$nin' &&
          value.some((v) => actual !== null && actual !== undefined && same(actual, v))
        )
          return false;
        if (op === '$gt' && !(actual > value)) return false;
        if (op === '$lte' && !(actual <= value)) return false;
        if (op === '$type' && typeof actual !== value) return false;
      }
      continue;
    }
    if (expected === null) {
      if (actual !== null && actual !== undefined) return false;
    } else if (actual === undefined || actual === null || !same(actual, expected)) return false;
  }
  return true;
}
function apply(doc, update) {
  for (const [k, v] of Object.entries(update.$set ?? {})) doc[k] = v;
  for (const k of Object.keys(update.$unset ?? {})) delete doc[k];
  for (const [k, v] of Object.entries(update.$inc ?? {})) doc[k] = (doc[k] ?? 0) + v;
  return doc;
}
function fakeDatabase(seed) {
  const data = Object.fromEntries(
    Object.entries(seed)
      .filter(([, rows]) => Array.isArray(rows))
      .map(([name, rows]) => [name, rows.map((r) => ({ ...r }))]),
  );
  const rows = (name) => (data[name] ??= []);
  const live = (name) => rows(name).filter((r) => !r.isDeleted);
  const collection = (name) => ({
    findOne: async (filter) => live(name).find((r) => matches(r, filter)) ?? null,
    find: (filter) => {
      let out = live(name).filter((r) => matches(r, filter));
      const cursor = {
        sort(spec) {
          const [[key, dir]] = Object.entries(spec);
          out = [...out].sort((a, b) => (String(a[key]) < String(b[key]) ? -dir : dir));
          return cursor;
        },
        limit(n) {
          out = out.slice(0, n);
          return cursor;
        },
        toArray: async () => out,
      };
      return cursor;
    },
    countDocuments: async (filter) => live(name).filter((r) => matches(r, filter)).length,
    insertOne: async (doc) => {
      rows(name).push({ _id: id(), isDeleted: false, ...doc });
      return { acknowledged: true };
    },
    updateOne: async (filter, update, options) => {
      const hit = live(name).find((r) => matches(r, filter));
      if (hit) apply(hit, update);
      else if (options?.upsert) rows(name).push({ _id: id(), ...filter, ...update.$setOnInsert });
      return { matchedCount: hit ? 1 : 0, modifiedCount: hit ? 1 : 0 };
    },
    updateMany: async (filter, update) => {
      const hits = live(name).filter((r) => matches(r, filter));
      hits.forEach((r) => apply(r, update));
      return { matchedCount: hits.length, modifiedCount: hits.length };
    },
    findOneAndUpdate: async (filter, update) => {
      const hit = live(name).find((r) => matches(r, filter));
      return hit ? apply(hit, update) : null;
    },
    deleteOne: async (filter) => {
      const hit = live(name).find((r) => matches(r, filter));
      if (hit) Object.assign(hit, { isDeleted: true, deletedAt: new Date() });
      return { deletedCount: hit ? 1 : 0 };
    },
    deleteMany: async (filter) => {
      const hits = live(name).filter((r) => matches(r, filter));
      hits.forEach((r) => (r.isDeleted = true));
      return { deletedCount: hits.length };
    },
  });
  return { collection, rows: live, all: rows };
}
const session = {};
const now = new Date('2030-01-01T00:00:00Z');

function circle({ adminId, memberId, extraAdminId }) {
  const groupId = id(),
    consentId = id();
  const member = (userId, role) => ({
    _id: id(),
    groupId,
    userId,
    role,
    relationLabel: null,
    joinedAt: now,
    removedAt: null,
    version: 1,
  });
  return {
    groupId,
    consentId,
    care_groups: [
      {
        _id: groupId,
        synthetic: true,
        name: 'Synthetic circle',
        status: 'ACTIVE',
        consentId,
        membershipVersion: 1,
        version: 1,
      },
    ],
    consent_records: [{ _id: consentId, groupId, recordedBy: adminId, withdrawnAt: null }],
    group_memberships: [
      member(adminId, 'PRIMARY_ADMIN'),
      ...(memberId ? [member(memberId, 'CAREGIVER')] : []),
      ...(extraAdminId ? [member(extraAdminId, 'PRIMARY_ADMIN')] : []),
    ],
  };
}
const user = (userId, extra = {}) => ({
  _id: userId,
  synthetic: true,
  name: 'Synthetic person',
  timezone: 'Asia/Kolkata',
  emailNormalized: 'qa@example.test',
  emailVerifiedAt: now,
  sessionEpoch: 3,
  mfaEnabled: true,
  mfaSecretEncrypted: 'sealed',
  notificationPreferences: { emailEnabled: true },
  disabledAt: null,
  createdAt: now,
  version: 1,
  ...extra,
});
const request = (userId, type, extra = {}) => ({
  _id: id(),
  userId,
  type,
  status: 'PENDING',
  requestedAt: now,
  version: 1,
  requestKey: 'key',
  requestHash: 'hash',
  ...extra,
});

test('soft delete disables the account, ends memberships, releases tasks and signs out', async () => {
  const adminId = id(),
    memberId = id();
  const c = circle({ adminId, memberId });
  const task = {
    _id: id(),
    groupId: c.groupId,
    assigneeId: memberId,
    createdBy: adminId,
    executionStatus: 'ACCEPTED',
    assignmentVersion: 2,
    version: 5,
  };
  const req = request(memberId, 'DELETE');
  const db = fakeDatabase({
    ...c,
    users: [user(memberId, { pictureVersion: 2 }), user(adminId)],
    profile_pictures: [{ _id: memberId, data: Buffer.from([0xff, 0xd8]), version: 2 }],
    tasks: [task, { ...task, _id: id(), executionStatus: 'COMPLETED' }],
    sessions: [{ _id: id(), userId: memberId, revokedAt: null }],
    refresh_tokens: [{ _id: id(), userId: memberId, revokedAt: null }],
    mfa_enrollments: [{ _id: id(), userId: memberId }],
    group_invites: [
      { _id: id(), invitedBy: memberId, status: 'PENDING', version: 1 },
      { _id: id(), invitedBy: memberId, status: 'ACCEPTED', version: 1 },
    ],
    identity_challenges: [{ _id: id(), userId: memberId, consumedAt: null }],
    privacy_requests: [req],
  });
  const {
    request: resolved,
    kind,
    outcome,
  } = await resolveRequest(db, session, req, {
    note: 'Done.',
  });
  assert.equal(kind, 'DELETE_ACCOUNT');
  assert.deepEqual(outcome, {
    privacyRequestId: req._id,
    circlesLeft: 1,
    circlesArchived: 0,
    tasksReleased: 1,
    invitesRevoked: 1,
  });
  assert.equal(resolved.status, 'RESOLVED');
  assert.equal(resolved.note, 'Done.');
  assert.ok(resolved.resolvedAt instanceof Date);
  assert.equal(resolved.exportAvailableUntil, undefined);
  assert.equal(resolved.version, 2);
  // The account is soft-deleted like any other record: invisible to reads, still stored.
  assert.equal(
    db.rows('users').find((u) => u._id === memberId),
    undefined,
  );
  const account = db.all('users').find((u) => u._id === memberId);
  assert.equal(account.isDeleted, true);
  assert.ok(account.deletedAt instanceof Date);
  assert.ok(account.disabledAt instanceof Date);
  assert.equal(account.sessionEpoch, 4);
  assert.equal(account.mfaEnabled, false);
  assert.ok(!('mfaSecretEncrypted' in account));
  assert.ok(!('notificationPreferences' in account));
  // The profile picture's bytes are gone for good, not only hidden.
  assert.ok(!('pictureVersion' in account));
  assert.equal(db.rows('profile_pictures').length, 0);
  assert.ok(!('data' in db.all('profile_pictures')[0]));
  assert.equal(account.name, 'Synthetic person', 'soft delete keeps the record');
  assert.equal(db.rows('users').find((u) => u._id === adminId).disabledAt, null);
  assert.ok(db.rows('sessions')[0].revokedAt instanceof Date);
  assert.ok(db.rows('refresh_tokens')[0].revokedAt instanceof Date);
  assert.equal(db.rows('mfa_enrollments').length, 0);
  assert.ok(db.rows('identity_challenges')[0].consumedAt instanceof Date);
  assert.deepEqual(
    db.rows('group_invites').map((i) => i.status),
    ['REVOKED', 'ACCEPTED'],
  );
  const membership = db.rows('group_memberships').find((m) => m.userId === memberId);
  assert.ok(membership.removedAt instanceof Date);
  assert.equal(membership.version, 2);
  const group = db.rows('care_groups')[0];
  assert.equal(group.status, 'ACTIVE');
  assert.equal(group.membershipVersion, 2);
  const open = db.rows('tasks').find((t) => t._id === task._id);
  assert.equal(open.assigneeId, null);
  assert.equal(open.assignmentStatus, 'UNASSIGNED');
  assert.equal(open.assignmentVersion, 3);
  assert.equal(db.rows('tasks')[1].assigneeId, memberId, 'completed tasks are left alone');
  assert.equal(db.rows('task_assignment_history')[0].reason, 'MEMBERSHIP_CHANGED');
  assert.deepEqual(
    db.rows('notifications').map((n) => [n.userId, n.type]),
    [[adminId, 'TASK_UNASSIGNED']],
  );
  const actions = db.rows('audit_logs').map((a) => a.action);
  assert.deepEqual(actions, [
    'TASK_ASSIGNED',
    'MEMBER_REMOVED',
    'GROUP_SCOPE_CHANGED',
    'ACCOUNT_DELETED',
    'PRIVACY_REQUEST_RESOLVED',
  ]);
  assert.ok(db.rows('audit_logs').every((a) => a.actorType === 'SYSTEM' && a.actorId === null));
  assert.deepEqual(
    db.rows('outbox_events').map((e) => e.eventType),
    ['TASK_ASSIGNED', 'MEMBER_REMOVED', 'GROUP_SCOPE_CHANGED'],
  );
  assert.equal(db.rows('timeline_entries')[0].entryType, 'MEMBER_REMOVED');
  // Terminal: a second resolution is refused.
  await assert.rejects(resolveRequest(db, session, resolved, {}), /INVALID_TRANSITION/);
});

test('soft delete refuses while the account is the only admin of a circle with members', async () => {
  const adminId = id(),
    memberId = id();
  const c = circle({ adminId, memberId });
  const db = fakeDatabase({ ...c, users: [user(adminId)] });
  await assert.rejects(softDeleteAccount(db, session, adminId, id()), (e) => {
    assert.equal(e.code, 'LAST_ADMIN_REQUIRED');
    assert.equal(e.status, 409);
    assert.equal(String(e.groupId), String(c.groupId));
    return true;
  });
  assert.equal(db.rows('users')[0].disabledAt, null, 'nothing written before the refusal');
  assert.equal(db.rows('group_memberships')[0].removedAt, null);
});

test('deleting the last member archives the circle; a second admin unblocks an admin', async () => {
  const soloId = id();
  const solo = circle({ adminId: soloId });
  const db = fakeDatabase({ ...solo, users: [user(soloId)] });
  const summary = await softDeleteAccount(db, session, soloId, id());
  assert.equal(summary.circlesArchived, 1);
  assert.equal(db.rows('care_groups')[0].status, 'ARCHIVED');
  const adminId = id(),
    otherAdmin = id();
  const shared = circle({ adminId, memberId: id(), extraAdminId: otherAdmin });
  const db2 = fakeDatabase({ ...shared, users: [user(adminId)] });
  const result = await softDeleteAccount(db2, session, adminId, id());
  assert.equal(result.circlesLeft, 1);
  assert.equal(result.circlesArchived, 0);
  assert.equal(db2.rows('care_groups')[0].status, 'ACTIVE');
});

test('withdrawal of a circle marks its consent and bumps the group for every member', async () => {
  const adminId = id(),
    memberId = id();
  const c = circle({ adminId, memberId });
  const req = request(memberId, 'WITHDRAW', { groupId: c.groupId });
  const db = fakeDatabase({ ...c, users: [user(memberId)], privacy_requests: [req] });
  const { kind, outcome } = await resolveRequest(db, session, req, {});
  assert.equal(kind, 'WITHDRAW_CIRCLE');
  assert.deepEqual(outcome, { groupId: c.groupId, consentId: c.consentId });
  const consent = db.rows('consent_records')[0];
  assert.ok(consent.withdrawnAt instanceof Date);
  assert.equal(consent.withdrawnBy, memberId);
  assert.equal(consent.withdrawalRequestId, req._id);
  assert.equal(db.rows('care_groups')[0].version, 2);
  assert.equal(db.rows('users')[0].disabledAt, null, 'the account itself is untouched');
  assert.deepEqual(
    db.rows('audit_logs').map((a) => a.action),
    ['CONSENT_WITHDRAWN', 'GROUP_SCOPE_CHANGED', 'PRIVACY_REQUEST_RESOLVED'],
  );
  assert.deepEqual(
    db.rows('outbox_events').map((e) => e.eventType),
    ['GROUP_SCOPE_CHANGED'],
  );
  // Already withdrawn, or requested by a non-member: refused.
  await assert.rejects(
    withdrawConsent(db, session, c.groupId, memberId, id()),
    /INVALID_TRANSITION/,
  );
  await assert.rejects(withdrawConsent(db, session, c.groupId, id(), id()), /NOT_GROUP_MEMBER/);
  // WITHDRAW with no circle is an account deletion.
  const whole = request(memberId, 'WITHDRAW');
  const db2 = fakeDatabase({
    ...circle({ adminId, memberId }),
    users: [user(memberId)],
    privacy_requests: [whole],
  });
  assert.equal((await resolveRequest(db2, session, whole, {})).kind, 'DELETE_ACCOUNT');
  assert.equal(db2.rows('users').length, 0, 'deleted account is hidden from reads');
  assert.equal(db2.all('users')[0].isDeleted, true);
});

test('export and rectify resolutions, review and rejection', async () => {
  const userId = id();
  const exportReq = request(userId, 'EXPORT');
  const rectifyReq = request(userId, 'RECTIFY', { status: 'IN_REVIEW' });
  const pending = request(userId, 'ACCESS');
  const db = fakeDatabase({
    users: [user(userId)],
    privacy_requests: [exportReq, rectifyReq, pending],
  });
  const exported = await resolveRequest(db, session, exportReq, { note: 'Ready to download.' });
  assert.equal(exported.kind, 'EXPORT');
  assert.equal(
    +exported.request.exportAvailableUntil - +exported.request.resolvedAt,
    72 * 3600 * 1000,
  );
  assert.equal(exported.request.resolution.kind, 'EXPORT');
  const rectified = await resolveRequest(db, session, rectifyReq, { name: '  Corrected Name ' });
  assert.equal(rectified.kind, 'RECTIFY');
  assert.deepEqual(rectified.outcome, { name: 'Corrected Name' });
  assert.equal(db.rows('users')[0].name, 'Corrected Name');
  assert.equal(db.rows('users')[0].version, 2);
  assert.equal(db.rows('users')[0].disabledAt, null);
  // RECTIFY needs a name or a note; the name must be valid.
  const empty = request(userId, 'RECTIFY');
  db.all('privacy_requests').push(empty);
  await assert.rejects(resolveRequest(db, session, empty, {}), /VALIDATION_FAILED/);
  await assert.rejects(resolveRequest(db, session, empty, { name: '   ' }), /VALIDATION_FAILED/);
  const reviewed = await reviewRequest(db, session, pending);
  assert.equal(reviewed.status, 'IN_REVIEW');
  await assert.rejects(reviewRequest(db, session, reviewed), /INVALID_TRANSITION/);
  const rejected = await rejectRequest(db, session, reviewed, 'Duplicate of an earlier request.');
  assert.equal(rejected.status, 'REJECTED');
  assert.equal(rejected.note, 'Duplicate of an earlier request.');
  assert.ok(rejected.resolvedAt instanceof Date);
  assert.equal(rejected.exportAvailableUntil, undefined);
  await assert.rejects(rejectRequest(db, session, rejected, 'again'), /INVALID_TRANSITION/);
  const statuses = db.rows('audit_logs').map((a) => a.action);
  assert.deepEqual(statuses, [
    'PRIVACY_REQUEST_RESOLVED',
    'ACCOUNT_RECTIFIED',
    'PRIVACY_REQUEST_RESOLVED',
    'PRIVACY_REQUEST_IN_REVIEW',
    'PRIVACY_REQUEST_REJECTED',
  ]);
});

test('the export holds the requester’s own records only, projected and bounded', async () => {
  const userId = id(),
    otherId = id();
  const c = circle({ adminId: otherId, memberId: userId });
  const req = request(userId, 'EXPORT', {
    status: 'RESOLVED',
    resolvedAt: now,
    exportAvailableUntil: new Date(+now + 3600000),
  });
  const db = fakeDatabase({
    ...c,
    users: [user(userId), user(otherId, { emailNormalized: 'other@example.test' })],
    privacy_requests: [req, request(otherId, 'DELETE')],
    tasks: [
      { _id: id(), groupId: c.groupId, createdBy: otherId, assigneeId: userId, title: 'mine' },
      { _id: id(), groupId: c.groupId, createdBy: otherId, assigneeId: otherId, title: 'theirs' },
    ],
    sessions: [{ _id: id(), userId, tokenHash: 'never', createdAt: now }],
    task_notes: Array.from({ length: 1001 }, (_, i) => ({
      _id: id(),
      authorId: userId,
      text: 'note ' + i,
    })),
  });
  const data = await buildExport(db, session, req, now);
  assert.equal(output('PrivacyExport', data), data);
  assert.equal(data.requestId, req._id.toHexString());
  assert.equal(data.availableUntil, req.exportAvailableUntil.toISOString());
  assert.deepEqual(data.account, {
    id: userId.toHexString(),
    name: 'Synthetic person',
    timezone: 'Asia/Kolkata',
    email: 'qa@example.test',
    emailVerifiedAt: now.toISOString(),
    mfaEnabled: true,
    createdAt: now.toISOString(),
  });
  assert.deepEqual(data.circles, [
    {
      id: c.groupId.toHexString(),
      name: 'Synthetic circle',
      role: 'CAREGIVER',
      relationLabel: null,
      joinedAt: now.toISOString(),
      removedAt: null,
    },
  ]);
  assert.deepEqual(
    data.records.tasks.map((t) => t.title),
    ['mine'],
  );
  assert.equal(data.records.privacy_requests.length, 1);
  assert.ok(!('requestHash' in data.records.privacy_requests[0]));
  assert.ok(!('tokenHash' in data.records.sessions[0]));
  assert.equal(data.records.task_notes.length, 1000);
  assert.deepEqual(data.truncated, ['task_notes']);
  assert.deepEqual(data.records.notification_preferences, [{ emailEnabled: true }]);
  assert.ok(!('users' in data.records));
  assert.ok(!JSON.stringify(data).includes('other@example.test'));
});
