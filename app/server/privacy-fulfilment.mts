// Privacy request fulfilment, pilot scope (owner decisions 19 December 2026): an operator
// reviews requests on the command line (`npm run privacy-admin`); the only user-facing part is
// the export download in privacy.mts. Erasure is the application's soft delete: the account row
// is flagged isDeleted like any other deleted record, so every read and every unique index
// treats it as gone (the e-mail can register again), while it stays in the database for the
// retention decision a production data-protection review will make.
import { randomUUID } from 'node:crypto';
import { syntheticOnly } from './app-env.mts';
import mongoose from 'mongoose';
import type { ClientSession, Document, Filter } from 'mongodb';
import type { Database } from './db.mts';
import { ensure, Fault } from './rules.mts';
import { clean } from './care-service.mts';
import { idText } from './domain-types.mts';
import type { GroupRow, Id, MemberRow, UserRow } from './http-types.mts';

export type PrivacyRow = {
  _id: Id;
  userId: Id;
  groupId?: Id;
  type: string;
  status: string;
  requestedAt: Date;
  version: number;
  requestKey: string;
  requestHash: string;
  details?: string;
  resolvedAt?: Date;
  note?: string;
  exportAvailableUntil?: Date;
  resolution?: Record<string, unknown>;
};
export type Resolution = { note?: string; name?: string };
export type ExportState = 'READY' | 'NOT_READY' | 'EXPIRED';
/** A fulfilment step refused because of the state of one circle; the operator sees which. */
export class CircleBlocked extends Fault {
  readonly groupId: Id;
  constructor(status: number, code: string, groupId: Id) {
    super(status, code);
    this.groupId = groupId;
  }
}
const exportRecordObject = (value: unknown) => {
  const out = exportRecord(value);
  return typeof out === 'object' && out !== null && !Array.isArray(out)
    ? (out as Record<string, unknown>)
    : {};
};

/** The export stays downloadable for 72 hours after a reviewer resolves the request. */
export const EXPORT_WINDOW_MS = 72 * 3600 * 1000;
/** At most this many records per collection go into one export. */
export const EXPORT_RECORD_LIMIT = 1000;
export const exportTypes = ['ACCESS', 'EXPORT'];
const admin = 'PRIMARY_ADMIN';

// ---- Pure rules (unit tested without a database) ----

/** PENDING → IN_REVIEW → RESOLVED | REJECTED; review may be skipped; terminal states are final. */
export function nextStatus(current: string, action: 'review' | 'resolve' | 'reject'): string {
  const open = current === 'PENDING' || current === 'IN_REVIEW';
  if (action === 'review') ensure(current === 'PENDING', 422, 'INVALID_TRANSITION');
  else ensure(open, 422, 'INVALID_TRANSITION');
  return action === 'review' ? 'IN_REVIEW' : action === 'resolve' ? 'RESOLVED' : 'REJECTED';
}
export const exportUntil = (resolvedAt: Date) => new Date(+resolvedAt + EXPORT_WINDOW_MS);
export function exportState(
  row: { type: string; status: string; exportAvailableUntil?: Date | null },
  now = new Date(),
): ExportState {
  if (!exportTypes.includes(row.type) || row.status !== 'RESOLVED' || !row.exportAvailableUntil)
    return 'NOT_READY';
  return +row.exportAvailableUntil > +now ? 'READY' : 'EXPIRED';
}
/** Which account-level effect a resolved request has. */
export function resolutionKind(row: { type: string; groupId?: Id | null }) {
  if (exportTypes.includes(row.type)) return 'EXPORT';
  if (row.type === 'RECTIFY') return 'RECTIFY';
  if (row.type === 'WITHDRAW' && row.groupId) return 'WITHDRAW_CIRCLE';
  return 'DELETE_ACCOUNT';
}
/** A circle admin cannot leave other members behind without an admin. */
export function leavingBlocked(members: MemberRow[], leaving: Id): Id | null {
  const active = members.filter((m) => !m.removedAt);
  const me = active.find((m) => idText(m.userId) === idText(leaving));
  if (!me || me.role !== admin) return null;
  const others = active.filter((m) => idText(m.userId) !== idText(leaving));
  return others.length && !others.some((m) => m.role === admin) ? me.groupId : null;
}
const secretKey = /hash|secret|encrypted|token|fence|^isDeleted$|^__v$/i;
/**
 * Export projection: plain JSON, ids as hex strings, dates as ISO strings, and no credential or
 * integrity material whatever a collection happens to store.
 */
export function exportRecord(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (value instanceof mongoose.Types.ObjectId) return value.toHexString();
  // Stored bytes (a profile picture) leave as base64 text.
  if (Buffer.isBuffer(value)) return value.toString('base64');
  if (value instanceof mongoose.mongo.Binary) return Buffer.from(value.buffer).toString('base64');
  if (Array.isArray(value)) return value.map(exportRecord);
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (secretKey.test(k) || v === undefined) continue;
      out[k === '_id' ? 'id' : k] = exportRecord(v);
    }
    return out;
  }
  return typeof value === 'bigint' ? value.toString() : value;
}
/** Collections exported for a requester, with the filter that makes a record theirs. */
export function ownedRecordFilters(user: Id): Record<string, Record<string, unknown>> {
  return {
    group_memberships: { userId: user },
    consent_records: { recordedBy: user },
    privacy_requests: { userId: user },
    sessions: { userId: user },
    notifications: { userId: user },
    tasks: { $or: [{ createdBy: user }, { assigneeId: user }] },
    task_notes: { authorId: user },
    task_assignment_history: { $or: [{ assigneeId: user }, { actorId: user }] },
    medications: { createdBy: user },
    medication_logs: { actedBy: user },
    dose_history: { actorId: user },
    medical_documents: { uploadedBy: user },
    emergency_notes: { createdBy: user },
    timeline_entries: { actorId: user },
    audit_logs: { actorId: user },
    group_invites: { invitedBy: user },
    invite_redemptions: { userId: user },
    // The profile picture, exported as base64 text of its JPEG.
    profile_pictures: { _id: user },
  };
}

// ---- Database operations (run inside a transaction supplied by the caller) ----

type Db = Database;
type Opt = { session: ClientSession };
const c = <T extends Document>(db: Db, n: string) => db.collection<T>(n);

async function systemEvent(
  db: Db,
  s: ClientSession,
  g: Id | null,
  type: string,
  aggregate: string,
  row: { _id: Id; version: number },
  metadata: Record<string, unknown>,
  outbox: boolean,
) {
  const now = new Date(),
    requestId = randomUUID(),
    o: Opt = { session: s };
  await c(db, 'audit_logs').insertOne(
    {
      groupId: g,
      actorType: 'SYSTEM',
      actorId: null,
      action: type,
      entityType: aggregate,
      entityId: row._id,
      requestId,
      metadata,
      occurredAt: now,
      createdAt: now,
    },
    o,
  );
  if (!outbox || !g) return;
  await c(db, 'outbox_events').insertOne(
    {
      eventId: randomUUID(),
      groupId: g,
      aggregateType: aggregate,
      aggregateId: row._id,
      aggregateVersion: row.version,
      eventType: type,
      actorType: 'SYSTEM',
      correlationId: requestId,
      occurredAt: now,
      audiencePolicy: 'SOURCE_AUTHORIZED',
      state: 'PENDING',
      attempts: 0,
      nextAttemptAt: now,
    },
    o,
  );
}

type TaskRow = {
  _id: Id;
  groupId: Id;
  version: number;
  assignmentVersion: number;
  assigneeId: Id | null;
  createdBy?: Id;
};
/** Open tasks assigned to a leaving member go back to unassigned; admins and creators are told. */
async function releaseTasks(db: Db, s: ClientSession, g: Id, user: Id, requestId: Id) {
  const o: Opt = { session: s };
  const tasks = await c<TaskRow>(db, 'tasks')
    .find(
      { groupId: g, assigneeId: user, executionStatus: { $nin: ['COMPLETED', 'CANCELLED'] } },
      o,
    )
    .limit(501)
    .toArray();
  ensure(tasks.length <= 500, 503, 'DEPENDENCY_UNAVAILABLE');
  const admins = await c<MemberRow>(db, 'group_memberships')
    .find({ groupId: g, role: admin, removedAt: null }, o)
    .toArray();
  for (const t of tasks) {
    const now = new Date(),
      next = t.assignmentVersion + 1;
    const r = await c<TaskRow>(db, 'tasks').updateOne(
      { _id: t._id, version: t.version },
      {
        $set: {
          assigneeId: null,
          assignmentStatus: 'UNASSIGNED',
          executionStatus: 'NOT_STARTED',
          updatedAt: now,
        },
        $unset: { assignedAt: '' },
        $inc: { version: 1, assignmentVersion: 1 },
      },
      o,
    );
    ensure(r.matchedCount === 1, 409, 'VERSION_CONFLICT');
    await c(db, 'task_assignment_history').insertOne(
      {
        groupId: g,
        taskId: t._id,
        assignmentVersion: next,
        action: 'UNASSIGNED',
        assigneeId: user,
        actorId: null,
        reason: 'MEMBERSHIP_CHANGED',
        occurredAt: now,
        createdAt: now,
      },
      o,
    );
    await c(db, 'job_execution_records').updateMany(
      {
        groupId: g,
        resourceId: t._id,
        assignmentVersion: { $lte: t.assignmentVersion },
        status: { $in: ['PENDING', 'RUNNING', 'FAILED'] },
      },
      { $set: { status: 'SUPERSEDED', updatedAt: now } },
      o,
    );
    await systemEvent(
      db,
      s,
      g,
      'TASK_ASSIGNED',
      'TASK',
      { _id: t._id, version: t.version + 1 },
      { assignmentVersion: next, privacyRequestId: requestId },
      true,
    );
    const targets = new Map(admins.map((m) => [idText(m.userId), m.userId]));
    if (t.createdBy) targets.set(idText(t.createdBy), t.createdBy);
    for (const [uid, who] of targets) {
      if (uid === idText(user)) continue;
      await c(db, 'notifications').updateOne(
        { userId: who, dedupeKey: 'unassigned:' + idText(t._id) + ':' + next },
        {
          $setOnInsert: {
            groupId: g,
            type: 'TASK_UNASSIGNED',
            sourceId: t._id,
            priority: 'NORMAL',
            state: 'UNREAD',
            deliveryState: 'PENDING',
            createdAt: now,
            updatedAt: now,
            version: 1,
          },
        },
        { ...o, upsert: true },
      );
    }
  }
  return tasks.length;
}

/** Ends one membership the way REMOVE_MEMBER does, as the system actor. */
async function endMembership(db: Db, s: ClientSession, m: MemberRow, requestId: Id) {
  const o: Opt = { session: s },
    now = new Date();
  const g = await c<GroupRow>(db, 'care_groups').findOne({ _id: m.groupId }, o);
  ensure(g, 503, 'DEPENDENCY_UNAVAILABLE');
  const released = await releaseTasks(db, s, g._id, m.userId, requestId);
  const next = await c<MemberRow>(db, 'group_memberships').findOneAndUpdate(
    { _id: m._id, version: m.version, removedAt: null },
    { $set: { removedAt: now, updatedAt: now }, $inc: { version: 1 } },
    { session: s, returnDocument: 'after', includeResultMetadata: false },
  );
  ensure(next, 409, 'VERSION_CONFLICT');
  const remaining = await c<MemberRow>(db, 'group_memberships').countDocuments(
    { groupId: g._id, removedAt: null },
    o,
  );
  const group = await c<GroupRow>(db, 'care_groups').findOneAndUpdate(
    { _id: g._id, version: g.version },
    {
      $set: {
        updatedAt: now,
        // A circle nobody belongs to any more stops generating doses and alerts.
        ...(remaining === 0 ? { status: 'ARCHIVED', archivedAt: now } : {}),
      },
      $inc: { version: 1, membershipVersion: 1 },
    },
    { session: s, returnDocument: 'after', includeResultMetadata: false },
  );
  ensure(group, 409, 'VERSION_CONFLICT');
  const meta = { membershipVersion: group.membershipVersion, privacyRequestId: requestId };
  await systemEvent(db, s, g._id, 'MEMBER_REMOVED', 'MEMBERSHIP', next, meta, true);
  await systemEvent(db, s, g._id, 'GROUP_SCOPE_CHANGED', 'GROUP', group, meta, true);
  await c(db, 'timeline_entries').insertOne(
    {
      groupId: g._id,
      entryType: 'MEMBER_REMOVED',
      title: 'Member removed',
      sourceType: 'MEMBERSHIP',
      referenceId: m._id,
      actorId: m.userId,
      occurredAt: now,
      createdAt: now,
    },
    o,
  );
  return { groupId: g._id, released, archived: remaining === 0 };
}

/**
 * Soft-deletes the requester's account: signed out everywhere, memberships ended (open tasks
 * released), pending invitations revoked, authenticator secret and e-mail settings removed, and
 * the account row deleted (isDeleted) so no read or unique key sees it again. Fails with
 * LAST_ADMIN_REQUIRED, changing nothing, while the account is the only admin of a circle that
 * still has other members: another admin must be appointed first.
 */
export async function softDeleteAccount(db: Db, s: ClientSession, user: Id, requestId: Id) {
  const o: Opt = { session: s },
    now = new Date();
  const memberships = await c<MemberRow>(db, 'group_memberships')
    .find({ userId: user, removedAt: null }, o)
    .limit(101)
    .toArray();
  ensure(memberships.length <= 100, 503, 'DEPENDENCY_UNAVAILABLE');
  for (const m of memberships) {
    const members = await c<MemberRow>(db, 'group_memberships')
      .find({ groupId: m.groupId, removedAt: null }, o)
      .limit(101)
      .toArray();
    const blocked = leavingBlocked(members, user);
    if (blocked) throw new CircleBlocked(409, 'LAST_ADMIN_REQUIRED', blocked);
  }
  const circles = [];
  for (const m of memberships) circles.push(await endMembership(db, s, m, requestId));
  const invites = await c(db, 'group_invites').updateMany(
    { invitedBy: user, status: 'PENDING' },
    {
      // The invited addresses go with the codes: nobody is left to ask who they were for.
      $set: {
        status: 'REVOKED',
        tokenEncrypted: null,
        intendedEmailEncrypted: null,
        updatedAt: now,
      },
      $inc: { version: 1 },
    },
    o,
  );
  const account = await c<UserRow>(db, 'users').updateOne(
    { _id: user, ...syntheticOnly(), disabledAt: null },
    {
      $set: { disabledAt: now, deletionRequestId: requestId, mfaEnabled: false, updatedAt: now },
      $unset: {
        mfaSecretEncrypted: '',
        mfaRecoveryHashes: '',
        mfaRecoveryCreatedAt: '',
        notificationPreferences: '',
        pictureVersion: '',
      },
      $inc: { version: 1, sessionEpoch: 1, authFence: 1 },
    },
    o,
  );
  ensure(account.matchedCount === 1, 422, 'INVALID_TRANSITION');
  // The profile picture's bytes go for good; its row is then deleted like every other record.
  await c(db, 'profile_pictures').updateOne({ _id: user }, { $unset: { data: '' } }, o);
  await c(db, 'profile_pictures').deleteOne({ _id: user }, o);
  // The audited delete: isDeleted and deletedAt. Reads and unique indexes skip the row from here.
  await c<UserRow>(db, 'users').deleteOne({ _id: user }, o);
  await c(db, 'sessions').updateMany(
    { userId: user, revokedAt: null },
    { $set: { revokedAt: now } },
    o,
  );
  await c(db, 'refresh_tokens').updateMany(
    { userId: user, revokedAt: null },
    { $set: { revokedAt: now } },
    o,
  );
  await c(db, 'mfa_enrollments').deleteMany({ userId: user }, o);
  await c(db, 'identity_challenges').updateMany(
    { userId: user, consumedAt: null },
    { $set: { consumedAt: now } },
    o,
  );
  const summary = {
    privacyRequestId: requestId,
    circlesLeft: circles.length,
    circlesArchived: circles.filter((x) => x.archived).length,
    tasksReleased: circles.reduce((n, x) => n + x.released, 0),
    invitesRevoked: invites.modifiedCount,
  };
  await systemEvent(
    db,
    s,
    null,
    'ACCOUNT_DELETED',
    'USER',
    { _id: user, version: 0 },
    summary,
    false,
  );
  return summary;
}

/**
 * Withdraws the consent record of one circle. scope() then refuses every member with
 * CONSENT_REQUIRED and the reconcile job stops generating doses and alerts for it. Nothing is
 * deleted; a later decision can archive or restore the circle.
 */
export async function withdrawConsent(
  db: Db,
  s: ClientSession,
  groupId: Id,
  user: Id,
  requestId: Id,
) {
  const o: Opt = { session: s },
    now = new Date();
  const g = await c<GroupRow>(db, 'care_groups').findOne({ _id: groupId, ...syntheticOnly() }, o);
  ensure(g, 404, 'RESOURCE_NOT_FOUND');
  const member = await c<MemberRow>(db, 'group_memberships').findOne(
    { groupId, userId: user, removedAt: null },
    o,
  );
  ensure(member, 403, 'NOT_GROUP_MEMBER');
  const consent = await c(db, 'consent_records').updateOne(
    { _id: g.consentId, groupId, withdrawnAt: null },
    { $set: { withdrawnAt: now, withdrawnBy: user, withdrawalRequestId: requestId } },
    o,
  );
  ensure(consent.matchedCount === 1, 422, 'INVALID_TRANSITION');
  const group = await c<GroupRow>(db, 'care_groups').findOneAndUpdate(
    { _id: groupId, version: g.version },
    { $set: { updatedAt: now }, $inc: { version: 1 } },
    { session: s, returnDocument: 'after', includeResultMetadata: false },
  );
  ensure(group, 409, 'VERSION_CONFLICT');
  const meta = { privacyRequestId: requestId, requestedBy: idText(user), role: member.role };
  await systemEvent(
    db,
    s,
    groupId,
    'CONSENT_WITHDRAWN',
    'CONSENT',
    { _id: g.consentId, version: 1 },
    meta,
    false,
  );
  await systemEvent(db, s, groupId, 'GROUP_SCOPE_CHANGED', 'GROUP', group, meta, true);
  return { groupId, consentId: g.consentId };
}

/** Corrects the account's display name on a RECTIFY request. */
export async function rectifyAccount(
  db: Db,
  s: ClientSession,
  user: Id,
  name: string,
  requestId: Id,
) {
  const next = clean(name, 1, 200),
    now = new Date();
  const r = await c<UserRow>(db, 'users').updateOne(
    { _id: user, ...syntheticOnly(), disabledAt: null },
    { $set: { name: next, updatedAt: now }, $inc: { version: 1 } },
    { session: s },
  );
  ensure(r.matchedCount === 1, 422, 'INVALID_TRANSITION');
  await systemEvent(
    db,
    s,
    null,
    'ACCOUNT_RECTIFIED',
    'USER',
    { _id: user, version: 0 },
    { privacyRequestId: requestId, field: 'name' },
    false,
  );
  return { name: next };
}

async function setStatus(
  db: Db,
  s: ClientSession,
  row: PrivacyRow,
  status: string,
  patch: Record<string, unknown>,
) {
  const next = await c<PrivacyRow>(db, 'privacy_requests').findOneAndUpdate(
    { _id: row._id, version: row.version },
    { $set: { status, updatedAt: new Date(), ...patch }, $inc: { version: 1 } },
    { session: s, returnDocument: 'after', includeResultMetadata: false },
  );
  ensure(next, 409, 'VERSION_CONFLICT');
  await systemEvent(
    db,
    s,
    row.groupId ?? null,
    'PRIVACY_REQUEST_' + status,
    'PRIVACY_REQUEST',
    next,
    { type: row.type, from: row.status },
    false,
  );
  return next;
}
export async function reviewRequest(db: Db, s: ClientSession, row: PrivacyRow) {
  return setStatus(db, s, row, nextStatus(row.status, 'review'), {});
}
export async function rejectRequest(db: Db, s: ClientSession, row: PrivacyRow, note: string) {
  return setStatus(db, s, row, nextStatus(row.status, 'reject'), {
    resolvedAt: new Date(),
    note: clean(note, 1, 1000),
  });
}
/**
 * Resolves a request by type: ACCESS/EXPORT open the download window; RECTIFY changes the name
 * when one is given; DELETE, and WITHDRAW without a circle, soft-delete the account; WITHDRAW
 * with a circle withdraws that circle's consent. All of it in the caller's transaction.
 */
export async function resolveRequest(
  db: Db,
  s: ClientSession,
  row: PrivacyRow,
  resolution: Resolution,
) {
  const status = nextStatus(row.status, 'resolve'),
    now = new Date(),
    kind = resolutionKind(row),
    note = resolution.note === undefined ? {} : { note: clean(resolution.note, 1, 1000) };
  let outcome: Record<string, unknown>;
  if (kind === 'EXPORT') outcome = { exportAvailableUntil: exportUntil(now) };
  else if (kind === 'RECTIFY') {
    ensure(
      resolution.name !== undefined || resolution.note !== undefined,
      422,
      'VALIDATION_FAILED',
    );
    outcome =
      resolution.name === undefined
        ? {}
        : await rectifyAccount(db, s, row.userId, resolution.name, row._id);
  } else if (kind === 'WITHDRAW_CIRCLE') {
    ensure(row.groupId, 422, 'INVALID_TRANSITION');
    outcome = await withdrawConsent(db, s, row.groupId, row.userId, row._id);
  } else outcome = await softDeleteAccount(db, s, row.userId, row._id);
  const resolved = await setStatus(db, s, row, status, {
    resolvedAt: now,
    ...note,
    ...(kind === 'EXPORT' ? outcome : {}),
    resolution: { kind, ...exportRecordObject(outcome) },
  });
  return { request: resolved, kind, outcome };
}

/** The export document for a resolved ACCESS/EXPORT request; a snapshot of what exists now. */
export async function buildExport(db: Db, s: ClientSession, row: PrivacyRow, now = new Date()) {
  const o: Opt = { session: s };
  const user = await c<UserRow & { notificationPreferences?: unknown }>(db, 'users').findOne(
    { _id: row.userId, ...syntheticOnly() },
    o,
  );
  ensure(user, 404, 'RESOURCE_NOT_FOUND');
  const memberships = await c<MemberRow>(db, 'group_memberships')
    .find({ userId: row.userId }, o)
    .sort({ _id: 1 })
    .limit(100)
    .toArray();
  const groups = await c<GroupRow>(db, 'care_groups')
    .find({ _id: { $in: memberships.map((m) => m.groupId) } }, { ...o, projection: { name: 1 } })
    .toArray();
  const names = new Map(groups.map((g) => [idText(g._id), g.name]));
  const records: Record<string, unknown[]> = {},
    truncated: string[] = [];
  for (const [collection, filter] of Object.entries(ownedRecordFilters(row.userId))) {
    const rows = await c(db, collection)
      .find(filter as Filter<Document>, o)
      .sort({ _id: -1 })
      .limit(EXPORT_RECORD_LIMIT + 1)
      .toArray();
    if (rows.length > EXPORT_RECORD_LIMIT) truncated.push(collection);
    records[collection] = rows.slice(0, EXPORT_RECORD_LIMIT).map(exportRecord);
  }
  if (user.notificationPreferences !== undefined)
    records.notification_preferences = [exportRecordObject(user.notificationPreferences)];
  return {
    requestId: idText(row._id),
    exportedAt: now.toISOString(),
    availableUntil: (row.exportAvailableUntil ?? now).toISOString(),
    account: {
      id: idText(user._id),
      name: user.name,
      timezone: user.timezone,
      ...(user.emailNormalized ? { email: user.emailNormalized } : {}),
      emailVerifiedAt: user.emailVerifiedAt ? user.emailVerifiedAt.toISOString() : null,
      mfaEnabled: !!user.mfaEnabled,
      createdAt: (user.createdAt instanceof Date
        ? user.createdAt
        : user._id.getTimestamp()
      ).toISOString(),
    },
    circles: memberships.map((m) => ({
      id: idText(m.groupId),
      name: names.get(idText(m.groupId)) ?? 'Care circle',
      role: m.role,
      relationLabel: m.relationLabel ?? null,
      joinedAt: m.joinedAt ? m.joinedAt.toISOString() : null,
      removedAt: m.removedAt ? m.removedAt.toISOString() : null,
    })),
    records,
    truncated,
  };
}
