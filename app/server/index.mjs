import express from 'express';
import helmet from 'helmet';
import { jwtVerify } from 'jose';
import { randomUUID, createHash } from 'node:crypto';
import { DateTime } from 'luxon';
import { fileURLToPath } from 'node:url';
import { connect, oid, tx } from './db.mjs';
import {
  Fault,
  ensure,
  roles,
  taskReadable,
  taskWritable,
  dosePatch,
  canonical,
} from './rules.mjs';
import { dto, input, output } from './contracts.mjs';
import { mountAuth } from './auth.mjs';
import { mountGroups } from './groups.mjs';
import { mountHandovers } from './handovers.mjs';
import { mountMedications } from './medications.mjs';
import { mountHistory } from './history.mjs';
import { mountNotifications } from './notifications.mjs';
import { mountVault } from './vault.mjs';
import mongoose from 'mongoose';
const db = await connect(),
  app = express(),
  api = express.Router();
const c = (n) => db.collection(n),
  key = new TextEncoder().encode(process.env.JWT_SECRET);
app.disable('x-powered-by');
app.use(helmet());
app.use((req, res, next) => {
  req.requestId = randomUUID();
  res.set('X-Request-Id', req.requestId);
  res.set('Cache-Control', 'no-store');
  next();
});
app.use(express.json({ limit: '32kb', strict: true }));
app.get('/health/live', (_req, res) => res.json({ status: 'ok', stage: 'synthetic-atlas' }));
async function auth(req) {
  let p;
  try {
    const header = req.get('Authorization');
    if (!header?.startsWith('Bearer ')) throw Error();
    p = (
      await jwtVerify(header.slice(7), key, {
        algorithms: ['HS256'],
        issuer: 'carecircle-local',
        audience: 'carecircle-api',
        requiredClaims: ['sub', 'sid', 'exp', 'iat', 'epoch'],
        maxTokenAge: '15m',
      })
    ).payload;
  } catch {
    throw new Fault(401, 'INVALID_TOKEN');
  }
  return { userId: oid(p.sub), sid: oid(p.sid), epoch: p.epoch };
}
async function sessionCheck(a, s) {
  const opt = { session: s };
  const user = await c('users').findOne(
    { _id: a.userId, sessionEpoch: a.epoch, disabledAt: null, synthetic: true },
    opt,
  );
  const session = await c('sessions').findOne(
    { _id: a.sid, userId: a.userId, revokedAt: null, expiresAt: { $gt: new Date() } },
    opt,
  );
  ensure(user && session && (user.emailVerifiedAt || user.phoneVerifiedAt), 401, 'SESSION_REVOKED');
  return session;
}
mountAuth(api, db, auth, sessionCheck);
async function scope(a, g, s, write = false) {
  const session = await sessionCheck(a, s),
    opt = { session: s };
  const member = await c('group_memberships').findOne(
    { groupId: g, userId: a.userId, removedAt: null },
    opt,
  );
  ensure(member && roles.includes(member.role), 403, 'NOT_GROUP_MEMBER');
  if (member.role === 'PRIMARY_ADMIN')
    ensure(session.mfaAt && Date.now() - +session.mfaAt < 43200000, 403, 'MFA_REQUIRED');
  const group = await c('care_groups').findOne({ _id: g, status: 'ACTIVE', synthetic: true }, opt);
  ensure(group, 403, 'CONSENT_REQUIRED');
  ensure(
    await c('consent_records').findOne(
      { _id: group.consentId, groupId: g, withdrawnAt: null },
      opt,
    ),
    403,
    'CONSENT_REQUIRED',
  );
  if (write) {
    const r = await c('care_groups').updateOne(
      { _id: g, status: 'ACTIVE', membershipVersion: group.membershipVersion },
      { $inc: { authFence: 1 } },
      opt,
    );
    ensure(r.matchedCount === 1, 409, 'VERSION_CONFLICT');
  }
  return { member, group };
}
mountGroups(api, db, auth, sessionCheck, scope);
const groupDto = (g, m) => dto('Group', { ...g, role: m.role });
api.post('/groups', async (req, res) => {
  input('/groups', 'post', req.body);
  const a = await auth(req),
    b = req.body,
    k = req.get('Idempotency-Key');
  ensure(
    k && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(k),
    400,
    'INVALID_REQUEST',
  );
  // Staging subset intentionally accepts fictional names and minimal medical fields only.
  ensure(
    b.name.trim() && b.recipient.name.trim() && DateTime.now().setZone(b.timezone).isValid,
    422,
    'VALIDATION_FAILED',
  );
  ensure(
    b.consent.noticeVersion === 'synthetic-v1' &&
      b.consent.authorityType === 'SELF' &&
      b.consent.scope === 'SYNTHETIC_TEST_ONLY' &&
      !b.consent.authorityRef,
    422,
    'CONSENT_REQUIRED',
  );
  ensure(
    Object.keys(b.recipient).every((x) => x === 'name') &&
      !b.emergencyContacts?.length &&
      !b.preferredHospital &&
      !b.insurance,
    422,
    'SYNTHETIC_DATA_ONLY',
  );
  const h = createHash('sha256')
    .update(JSON.stringify(canonical(b)))
    .digest('hex');
  const group = await tx(async (s) => {
    const opt = { session: s },
      session = await sessionCheck(a, s);
    ensure(session.mfaAt && Date.now() - +session.mfaAt < 600000, 403, 'MFA_REQUIRED');
    // Serialize onboarding against other account-level writes.
    const fenced = await c('users').updateOne(
      { _id: a.userId, sessionEpoch: a.epoch, disabledAt: null, mfaEnabled: true },
      { $inc: { onboardingFence: 1 } },
      opt,
    );
    ensure(fenced.matchedCount === 1, 403, 'MFA_REQUIRED');
    const query = { userId: a.userId, groupId: null, operation: 'CREATE_GROUP', key: k };
    const prior = await c('idempotency_records').findOne(query, opt);
    if (prior) {
      ensure(prior.requestHash === h, 409, 'IDEMPOTENCY_KEY_REUSED');
      const { group, member } = await scope(a, prior.responseRef, s);
      return groupDto(group, member);
    }
    const ms = await c('group_memberships')
      .find({ userId: a.userId, removedAt: null }, opt)
      .limit(101)
      .toArray();
    ensure(
      ms.length < 100 &&
        (!ms.length || ms.some((m) => ['PRIMARY_ADMIN', 'FAMILY_MEMBER'].includes(m.role))),
      403,
      'INSUFFICIENT_GROUP_ROLE',
    );
    const now = new Date(),
      gid = new mongoose.Types.ObjectId(),
      cid = new mongoose.Types.ObjectId();
    const g = {
      _id: gid,
      synthetic: true,
      name: b.name.trim(),
      timezone: b.timezone,
      recipient: {
        name: b.recipient.name.trim(),
        gender: 'UNKNOWN',
        bloodGroup: 'UNKNOWN',
        allergies: null,
        chronicConditions: null,
      },
      emergencyContacts: [],
      status: 'ACTIVE',
      consentId: cid,
      membershipVersion: 1,
      authFence: 0,
      activeAdminCount: 1,
      activeMemberCount: 1,
      version: 1,
      createdAt: now,
      updatedAt: now,
      createdBy: a.userId,
    };
    const member = {
      groupId: gid,
      userId: a.userId,
      role: 'PRIMARY_ADMIN',
      relationLabel: 'Creator',
      joinedAt: now,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    await c('care_groups').insertOne(g, opt);
    await c('consent_records').insertOne(
      {
        _id: cid,
        groupId: gid,
        authorityType: 'SELF',
        noticeVersion: 'synthetic-v1',
        scope: 'SYNTHETIC_TEST_ONLY',
        recordedBy: a.userId,
        recordedAt: now,
      },
      opt,
    );
    await c('group_memberships').insertOne(member, opt);
    await c('timeline_entries').insertOne(
      {
        groupId: gid,
        entryType: 'GROUP_CREATED',
        title: 'Care circle created',
        sourceType: 'GROUP',
        referenceId: gid,
        groupNameAtEvent: g.name,
        actorId: a.userId,
        occurredAt: now,
        createdAt: now,
      },
      opt,
    );
    await c('audit_logs').insertOne(
      {
        groupId: gid,
        actorType: 'USER',
        actorId: a.userId,
        action: 'GROUP_CREATED',
        entityType: 'GROUP',
        entityId: gid,
        requestId: req.requestId,
        metadata: { newVersion: 1 },
        occurredAt: now,
        createdAt: now,
      },
      opt,
    );
    await c('outbox_events').insertOne(
      {
        eventId: randomUUID(),
        groupId: gid,
        aggregateType: 'GROUP',
        aggregateId: gid,
        aggregateVersion: 1,
        eventType: 'GROUP_CREATED',
        actorType: 'USER',
        actorId: a.userId,
        correlationId: req.requestId,
        occurredAt: now,
        audiencePolicy: 'SOURCE_AUTHORIZED',
        state: 'PENDING',
        attempts: 0,
        nextAttemptAt: now,
      },
      opt,
    );
    await c('idempotency_records').insertOne(
      {
        ...query,
        requestHash: h,
        responseRef: gid,
        responseVersion: 1,
        statusCode: 201,
        expiresAt: new Date(+now + 30 * 86400000),
      },
      opt,
    );
    return groupDto(g, member);
  });
  res.status(201).json(group);
});
async function roster(g, s) {
  const members = await c('group_memberships')
    .find({ groupId: g, removedAt: null }, { session: s })
    .limit(101)
    .toArray();
  ensure(members.length <= 100, 503, 'DEPENDENCY_UNAVAILABLE');
  const users = await c('users')
    .find(
      { _id: { $in: members.map((m) => m.userId) }, synthetic: true, disabledAt: null },
      { session: s, projection: { name: 1 } },
    )
    .toArray();
  const names = new Map(users.map((u) => [String(u._id), u.name]));
  return members
    .filter((m) => names.has(String(m.userId)))
    .map((m) => dto('Member', { ...m, name: names.get(String(m.userId)) }));
}
async function taskDto(t, role, s) {
  const ids = [...(t.prerequisiteDocIds || []), ...(t.outcome?.uploadedDocIds || [])];
  const filter = {
    _id: { $in: ids },
    groupId: t.groupId,
    isArchived: false,
    scanState: 'CLEAN',
    purgedAt: null,
    purgingAt: null,
    ...(role === 'CAREGIVER' ? { sharedWithCaregivers: true } : {}),
  };
  const allowed = new Set(
    (
      await c('medical_documents')
        .find(filter, { session: s, projection: { _id: 1 } })
        .toArray()
    ).map((x) => String(x._id)),
  );
  const visible = (x) => x.filter((i) => allowed.has(String(i)));
  return dto('Task', {
    ...t,
    isOverdue:
      !['COMPLETED', 'CANCELLED'].includes(t.executionStatus) &&
      Date.now() >= +t.scheduledAt + 7200000,
    prerequisiteDocIds: visible(t.prerequisiteDocIds || []),
    ...(t.outcome
      ? { outcome: { ...t.outcome, uploadedDocIds: visible(t.outcome.uploadedDocIds || []) } }
      : {}),
  });
}
mountHandovers(api, db, auth, scope, taskDto);
mountMedications(api, db, auth, scope);
mountHistory(api, db, auth, scope);
mountNotifications(api, db, auth, scope, sessionCheck);
mountVault(api, db, auth, scope);
const read = (fn) => async (req, res) => {
  const a = await auth(req);
  const result = await tx((s) => fn(req, a, s));
  res.json(result);
};
api.get(
  '/groups',
  read(async (_req, a, s) => {
    await sessionCheck(a, s);
    const ms = await c('group_memberships')
      .find({ userId: a.userId, removedAt: null }, { session: s })
      .limit(101)
      .toArray();
    ensure(ms.length <= 100, 503, 'DEPENDENCY_UNAVAILABLE');
    const items = [];
    let mfaBlocked = false;
    for (const m of ms) {
      try {
        const { group, member } = await scope(a, m.groupId, s);
        items.push(groupDto(group, member));
      } catch (e) {
        if (!(e instanceof Fault) || e.status !== 403) throw e;
        if (e.code === 'MFA_REQUIRED') mfaBlocked = true;
      }
    }
    if (!items.length && mfaBlocked) throw new Fault(403, 'MFA_REQUIRED');
    return output('GroupPage', { items, nextCursor: null });
  }),
);
api.get(
  '/groups/:groupId',
  read(async (req, a, s) => {
    const { group, member } = await scope(a, oid(req.params.groupId), s);
    return groupDto(group, member);
  }),
);
api.get(
  '/groups/:groupId/members',
  read(async (req, a, s) => {
    const g = oid(req.params.groupId);
    await scope(a, g, s);
    return output('MemberPage', { items: await roster(g, s), nextCursor: null });
  }),
);
api.get(
  '/groups/:groupId/snapshot',
  read(async (req, a, s) => {
    const g = oid(req.params.groupId),
      { group, member } = await scope(a, g, s);
    const local = DateTime.now().setZone(group.timezone);
    ensure(local.isValid, 503, 'DEPENDENCY_UNAVAILABLE');
    const day = local.startOf('day'),
      end = day.plus({ days: 1 }),
      weekEnd = local.endOf('week');
    const tasks = await c('tasks')
      .find(
        {
          groupId: g,
          executionStatus: { $nin: ['COMPLETED', 'CANCELLED'] },
          scheduledAt: { $lte: weekEnd.toJSDate() },
          ...(member.role === 'CAREGIVER' ? { assigneeId: a.userId } : {}),
        },
        { session: s },
      )
      .sort({ scheduledAt: 1, _id: 1 })
      .limit(501)
      .toArray();
    const meds = await c('medications')
      .find({ groupId: g, isActive: true }, { session: s })
      .limit(501)
      .toArray();
    const doses = await c('medication_logs')
      .find(
        {
          groupId: g,
          $or: [
            { scheduledAt: { $gte: day.toJSDate(), $lt: end.toJSDate() } },
            { doseType: 'PRN', actedAt: { $gte: day.toJSDate(), $lt: end.toJSDate() } },
          ],
        },
        { session: s },
      )
      .sort({ scheduledAt: 1, _id: 1 })
      .limit(1001)
      .toArray();
    const projected = [];
    for (const t of tasks.slice(0, 500)) projected.push(await taskDto(t, member.role, s));
    const visibleDocs = {
      groupId: g,
      isArchived: false,
      scanState: 'CLEAN',
      purgedAt: null,
      purgingAt: null,
      ...(member.role === 'CAREGIVER' ? { sharedWithCaregivers: true } : {}),
    };
    const documentCount = await c('medical_documents').countDocuments(visibleDocs, { session: s });
    const medProjected = [];
    for (const m of meds.slice(0, 500)) {
      const d = m.linkedPrescriptionDocId
        ? await c('medical_documents').findOne(
            { _id: m.linkedPrescriptionDocId, ...visibleDocs },
            { session: s },
          )
        : null;
      medProjected.push(dto('Medication', { ...m, linkedPrescriptionDocId: d ? d._id : null }));
    }
    return output('Snapshot', {
      documentCount,
      snapshotId: randomUUID(),
      serverTime: new Date().toISOString(),
      group: groupDto(group, member),
      members: await roster(g, s),
      tasks: projected,
      medications: medProjected,
      doseLogs: doses.slice(0, 1000).map((d) => dto('Dose', d)),
      truncated: tasks.length > 500 || meds.length > 500 || doses.length > 1000,
    });
  }),
);
api.get(
  '/tasks/:taskId',
  read(async (req, a, s) => {
    const t = await c('tasks').findOne({ _id: oid(req.params.taskId) }, { session: s });
    ensure(t, 404, 'RESOURCE_NOT_FOUND');
    const { member } = await scope(a, t.groupId, s);
    ensure(taskReadable(member.role, a.userId, t), 404, 'RESOURCE_NOT_FOUND');
    return taskDto(t, member.role, s);
  }),
);
function mutation({
  path,
  method,
  collection,
  param,
  operation,
  event,
  aggregate,
  schema,
  authorize,
  apply,
}) {
  return async (req, res) => {
    input(path, method, req.body);
    const a = await auth(req),
      target = oid(req.params[param]),
      idempotencyKey = req.get('Idempotency-Key'),
      match = req.get('If-Match');
    ensure(
      idempotencyKey &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          idempotencyKey,
        ) &&
        match &&
        /^"[1-9][0-9]{0,9}"$/.test(match),
      400,
      'INVALID_REQUEST',
    );
    const version = Number(match.slice(1, -1)),
      hash = createHash('sha256')
        .update(
          JSON.stringify(
            canonical({ target: String(target), params: req.params, body: req.body, version }),
          ),
        )
        .digest('hex');
    const result = await tx(async (s) => {
      const opt = { session: s },
        r = await c(collection).findOne({ _id: target }, opt);
      ensure(r, 404, 'RESOURCE_NOT_FOUND');
      const { member } = await scope(a, r.groupId, s, true);
      authorize(r, member, a);
      const query = { userId: a.userId, groupId: r.groupId, operation, key: idempotencyKey };
      const prior = await c('idempotency_records').findOne(query, opt);
      if (prior) {
        ensure(prior.requestHash === hash, 409, 'IDEMPOTENCY_KEY_REUSED');
        return schema === 'Task' ? taskDto(r, member.role, s) : dto(schema, r);
      }
      ensure(r.version === version, 409, 'VERSION_CONFLICT');
      const now = new Date(),
        patch = await apply(r, req, a, s, now);
      const changed = await c(collection).findOneAndUpdate(
        { _id: target, groupId: r.groupId, version },
        { $set: patch, $inc: { version: 1 } },
        { ...opt, returnDocument: 'after' },
      );
      ensure(changed, 409, 'VERSION_CONFLICT');
      await c('audit_logs').insertOne(
        {
          groupId: r.groupId,
          actorType: 'USER',
          actorId: a.userId,
          action: event,
          entityType: aggregate,
          entityId: target,
          requestId: req.requestId,
          metadata: { previousVersion: version, newVersion: changed.version },
          occurredAt: now,
          createdAt: now,
        },
        opt,
      );
      await c('outbox_events').insertOne(
        {
          eventId: randomUUID(),
          groupId: r.groupId,
          aggregateType: aggregate,
          aggregateId: target,
          aggregateVersion: changed.version,
          eventType: event,
          actorType: 'USER',
          actorId: a.userId,
          correlationId: req.requestId,
          occurredAt: now,
          audiencePolicy: 'SOURCE_AUTHORIZED',
          state: 'PENDING',
          attempts: 0,
          nextAttemptAt: now,
        },
        opt,
      );
      await c('idempotency_records').insertOne(
        {
          ...query,
          requestHash: hash,
          responseRef: target,
          responseVersion: changed.version,
          statusCode: 200,
          expiresAt: new Date(+now + 30 * 86400000),
        },
        opt,
      );
      return schema === 'Task' ? taskDto(changed, member.role, s) : dto(schema, changed);
    });
    res.json(result);
  };
}
api.post(
  '/medication-logs/:logId/ack',
  mutation({
    path: '/medication-logs/{logId}/ack',
    method: 'post',
    collection: 'medication_logs',
    param: 'logId',
    operation: 'LOG_MEDICATION_DOSE',
    event: 'DOSE_STATUS_CHANGED',
    aggregate: 'DOSE',
    schema: 'Dose',
    authorize: () => {},
    apply: async (r, req, a, s, now) => {
      const patch = dosePatch(r, req.body, a.userId, now);
      await c('dose_history').insertOne(
        {
          groupId: r.groupId,
          logId: r._id,
          previousStatus: r.status,
          newStatus: patch.status,
          previousVersion: r.version,
          actorId: a.userId,
          reason: patch.skipReason || patch.lateReason,
          actedAt: patch.actedAt,
          recordedAt: now,
          requestId: req.requestId,
          createdAt: now,
        },
        { session: s },
      );
      await c('notifications').updateMany(
        {
          groupId: r.groupId,
          sourceId: r._id,
          type: 'DOSE_MISSED_ALERT',
          state: { $ne: 'RESOLVED' },
        },
        { $set: { state: 'RESOLVED', resolvedAt: now }, $inc: { version: 1 } },
        { session: s },
      );
      return patch;
    },
  }),
);
api.patch(
  '/tasks/:taskId/checklist/:itemId',
  mutation({
    path: '/tasks/{taskId}/checklist/{itemId}',
    method: 'patch',
    collection: 'tasks',
    param: 'taskId',
    operation: 'TOGGLE_CHECKLIST_ITEM',
    event: 'TASK_CHECKLIST_UPDATED',
    aggregate: 'TASK',
    schema: 'Task',
    authorize: (t, m, a) =>
      ensure(taskWritable(m.role, a.userId, t), 403, 'FORBIDDEN_RESOURCE_OWNER'),
    apply: async (t, req, a, _s, now) => {
      ensure(t.assignmentVersion === req.body.assignmentVersion, 409, 'ASSIGNMENT_CHANGED');
      const item = oid(req.params.itemId);
      ensure(
        t.checklist.some((x) => String(x.id) === String(item)),
        404,
        'RESOURCE_NOT_FOUND',
      );
      return {
        checklist: t.checklist.map((x) =>
          String(x.id) === String(item)
            ? {
                ...x,
                isDone: req.body.isDone,
                modifiedAt: now,
                modifiedBy: a.userId,
                ...(req.body.isDone
                  ? { doneAt: now, doneBy: a.userId }
                  : { doneAt: null, doneBy: null }),
              }
            : x,
        ),
        executionStatus: req.body.isDone ? 'IN_PROGRESS' : t.executionStatus,
        updatedAt: now,
        updatedBy: a.userId,
      };
    },
  }),
);
api.use((_req, _res, next) => next(new Fault(503, 'DEPENDENCY_UNAVAILABLE')));
app.use('/api/v2', api);
app.use(
  express.static(fileURLToPath(new URL('../dist', import.meta.url)), {
    index: 'index.html',
    dotfiles: 'deny',
  }),
);
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status =
    err instanceof Fault
      ? err.status
      : err.type === 'entity.parse.failed'
        ? 400
        : err.type === 'entity.too.large'
          ? 413
          : 503;
  const code =
    err instanceof Fault
      ? err.code
      : status === 400
        ? 'INVALID_REQUEST'
        : status === 413
          ? 'FILE_TOO_LARGE'
          : 'DEPENDENCY_UNAVAILABLE';
  res
    .status(status)
    .json({ error: { code, message: code, details: {}, requestId: req.requestId } });
});
app.listen(Number(process.env.PORT || 8080), '127.0.0.1', () =>
  console.log('CareCircle synthetic-only server connected to Atlas; listening on loopback'),
);
