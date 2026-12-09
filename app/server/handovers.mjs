import { oid } from './db.mjs';
import { ensure, taskReadable, taskWritable } from './rules.mjs';
import { dto } from './contracts.mjs';
import { canReadDocument, validEvidence } from './vault-rules.mjs';
import { careService, id, same, manager, terminal, clean } from './care-service.mjs';
export function mountHandovers(api, db, auth, scope, taskDto) {
  const h = careService(api, db, auth, scope),
    { c, opt, event, timeline, notify, change, route, read, page } = h;
  const project = (r, x) => {
    ensure(taskReadable(x.member.role, x.a.userId, r), 404, 'RESOURCE_NOT_FOUND');
    return taskDto(r, x.member.role, x.s);
  };
  const manage = (x) => ensure(manager(x.member), 403, 'INSUFFICIENT_GROUP_ROLE');
  const own = (x, t) =>
    ensure(
      taskReadable(x.member.role, x.a.userId, t) &&
        same(t.assigneeId, x.a.userId) &&
        x.member.role !== 'CARE_RECIPIENT',
      403,
      'FORBIDDEN_RESOURCE_OWNER',
    );
  const writable = (x, t) =>
    ensure(taskWritable(x.member.role, x.a.userId, t), 403, 'FORBIDDEN_RESOURCE_OWNER');
  const open = (t) => ensure(!terminal(t), 409, 'INVALID_TRANSITION');
  const current = (t, b) =>
    ensure(t.assignmentVersion === b.assignmentVersion, 409, 'ASSIGNMENT_CHANGED');
  async function eligible(x, u) {
    const m = await c('group_memberships').findOne(
      { groupId: x.g, userId: u, removedAt: null },
      opt(x.s),
    );
    ensure(
      m && ['PRIMARY_ADMIN', 'FAMILY_MEMBER', 'CAREGIVER'].includes(m.role),
      422,
      'INVALID_ASSIGNEE',
    );
  }
  async function history(x, t, action, assignee, reason) {
    const now = new Date();
    await c('task_assignment_history').insertOne(
      {
        groupId: x.g,
        taskId: t._id,
        assignmentVersion: t.assignmentVersion,
        action,
        assigneeId: assignee ?? null,
        actorId: x.a.userId,
        ...(reason ? { reason } : {}),
        occurredAt: now,
        createdAt: now,
      },
      opt(x.s),
    );
  }
  async function invalidate(x, t) {
    await c('job_execution_records').updateMany(
      { groupId: x.g, resourceId: t._id, status: { $in: ['PENDING', 'RUNNING', 'FAILED'] } },
      { $set: { status: 'SUPERSEDED', updatedAt: new Date() } },
      opt(x.s),
    );
  }
  async function fields(x, b) {
    const p = {};
    for (const k of ['type', 'requiresDocumentUpload']) if (b[k] !== undefined) p[k] = b[k];
    if (b.title !== undefined) p.title = clean(b.title, 1, 200);
    if (b.description !== undefined) p.description = clean(b.description);
    if (b.scheduledAt !== undefined) p.scheduledAt = new Date(b.scheduledAt);
    if (b.location) {
      if (b.location.mapUrl) {
        let u;
        try {
          u = new URL(b.location.mapUrl);
        } catch {
          /* Invalid URLs are rejected below. */
        }
        ensure(u?.protocol === 'https:' && !u.username && !u.password, 422, 'VALIDATION_FAILED');
      }
      p.location = { ...b.location, facilityName: clean(b.location.facilityName, 1, 200) };
    }
    if (b.prerequisiteDocIds !== undefined) {
      const ids = b.prerequisiteDocIds.map(oid);
      ensure(new Set(ids.map(String)).size === ids.length, 422, 'VALIDATION_FAILED');
      for (const did of ids) {
        const d = await c('medical_documents').findOne({ _id: did, groupId: x.g }, opt(x.s));
        ensure(
          d && canReadDocument(x.member.role, x.a.userId, d),
          422,
          'INVALID_DOCUMENT_REFERENCE',
        );
      }
      p.prerequisiteDocIds = ids;
    }
    return p;
  }
  const base = { collection: 'tasks', schema: 'Task', project };
  route({
    ...base,
    path: '/groups/:groupId/tasks',
    contract: '/groups/{groupId}/tasks',
    operation: 'CREATE_TASK',
    status: 201,
    authorize: manage,
    apply: async (x, _, b) => {
      const now = new Date(),
        assignee = b.assigneeId ? oid(b.assigneeId) : null;
      if (assignee) await eligible(x, assignee);
      const t = {
        _id: id(),
        groupId: x.g,
        prerequisiteDocIds: [],
        ...(await fields(x, b)),
        assigneeId: assignee,
        assignmentStatus: assignee ? 'PENDING_ACCEPTANCE' : 'UNASSIGNED',
        executionStatus: 'NOT_STARTED',
        assignmentVersion: 1,
        scheduleVersion: 1,
        version: 1,
        checklist: (b.checklist || []).map((i) => ({
          id: id(),
          label: clean(i.label, 1, 200),
          isDone: false,
          modifiedAt: now,
          modifiedBy: x.a.userId,
        })),
        createdBy: x.a.userId,
        createdAt: now,
        updatedAt: now,
        ...(assignee ? { assignedAt: now } : {}),
      };
      await c('tasks').insertOne(t, opt(x.s));
      if (assignee) {
        await history(x, t, 'ASSIGNED', assignee);
        await notify(x, assignee, 'TASK_ASSIGNED', t, t.assignmentVersion);
      }
      await event(x, 'TASK_CREATED', 'TASK', t);
      return t;
    },
  });
  const task = (suffix, method, operation, authorize, apply, extra = {}) =>
    route({
      ...base,
      param: 'taskId',
      path: '/tasks/:taskId' + suffix,
      contract: '/tasks/{taskId}' + suffix,
      method,
      operation,
      authorize,
      apply,
      ...extra,
    });
  task('', 'patch', 'EDIT_TASK', manage, async (x, t, b) => {
    open(t);
    const p = await fields(x, b),
      rescheduled = p.scheduledAt && +p.scheduledAt !== +t.scheduledAt;
    if (rescheduled) {
      p.scheduleVersion = t.scheduleVersion + 1;
      await invalidate(x, t);
    }
    const n = await change(x, 'tasks', t, p);
    await event(x, 'TASK_UPDATED', 'TASK', n);
    return n;
  });
  task('/assign', 'patch', 'ASSIGN_TASK', manage, async (x, t, b) => {
    open(t);
    const u = oid(b.assigneeId);
    await eligible(x, u);
    await invalidate(x, t);
    const n = await change(x, 'tasks', t, {
      assigneeId: u,
      assignmentStatus: 'PENDING_ACCEPTANCE',
      executionStatus: 'NOT_STARTED',
      assignmentVersion: t.assignmentVersion + 1,
      assignedAt: new Date(),
    });
    await history(x, n, t.assigneeId ? 'REASSIGNED' : 'ASSIGNED', u);
    await notify(x, u, 'TASK_ASSIGNED', n, n.assignmentVersion);
    if (t.assigneeId && !same(t.assigneeId, u))
      await notify(x, t.assigneeId, 'TASK_UNASSIGNED', n, n.assignmentVersion);
    await event(x, 'TASK_ASSIGNED', 'TASK', n);
    return n;
  });
  task(
    '/respond',
    'post',
    'RESPOND_TASK',
    own,
    async (x, t, b) => {
      open(t);
      current(t, b);
      ensure(t.assignmentStatus === 'PENDING_ACCEPTANCE', 409, 'INVALID_TRANSITION');
      const accept = b.action === 'ACCEPT';
      const n = await change(
        x,
        'tasks',
        t,
        accept
          ? {
              assignmentStatus: 'ACCEPTED',
              executionStatus:
                Date.now() >= +t.scheduledAt - 7200000 ? 'IN_PROGRESS' : 'NOT_STARTED',
            }
          : {
              assignmentStatus: 'UNASSIGNED',
              assigneeId: null,
              executionStatus: 'NOT_STARTED',
              assignmentVersion: t.assignmentVersion + 1,
            },
        accept ? {} : { assignedAt: '' },
      );
      await history(
        x,
        n,
        accept ? 'ACCEPTED' : 'DECLINED',
        x.a.userId,
        accept ? null : clean(b.declineReason, 1, 500),
      );
      if (!accept) await invalidate(x, t);
      await notify(x, t.createdBy, accept ? 'TASK_ACCEPTED' : 'TASK_DECLINED', n, n.version);
      await event(x, accept ? 'TASK_ACCEPTED' : 'TASK_DECLINED', 'TASK', n);
      return n;
    },
    {
      project: (r, x) => {
        if (
          x.req.body.action === 'DECLINE' &&
          r.assigneeId === null &&
          x.member.role === 'CAREGIVER'
        )
          return taskDto(
            {
              ...r,
              title: 'Assignment declined',
              description: undefined,
              location: undefined,
              checklist: [],
              prerequisiteDocIds: [],
              outcome: undefined,
            },
            x.member.role,
            x.s,
          );
        return project(r, x);
      },
    },
  );
  task(
    '/notes',
    'post',
    'ADD_TASK_NOTE',
    writable,
    async (x, t, b) => {
      current(t, b);
      const now = new Date(),
        client = new Date(b.clientOccurredAt);
      ensure(+client <= +now + 120000, 422, 'VALIDATION_FAILED');
      await c('task_notes').insertOne(
        {
          groupId: x.g,
          taskId: t._id,
          authorId: x.a.userId,
          text: clean(b.text),
          occurredAt: now,
          clientOccurredAt: client,
          createdAt: now,
        },
        opt(x.s),
      );
      const n = await change(x, 'tasks', t, {});
      await event(x, 'TASK_NOTE_ADDED', 'TASK', n);
      return n;
    },
    { replayAuthorize: own },
  );
  async function outcome(x, t, b, correction) {
    current(t, b);
    const summaryNote = clean(b.summaryNote, 8, 2000),
      docReason = b.noDocumentReason ? clean(b.noDocumentReason, 10, 500) : null;
    const evidence = b.uploadedDocIds.map(oid);
    ensure(
      new Set(evidence.map(String)).size === evidence.length && !(evidence.length && docReason),
      422,
      'VALIDATION_FAILED',
    );
    for (const did of evidence) {
      const d = await c('medical_documents').findOne({ _id: did, groupId: x.g }, opt(x.s));
      ensure(
        validEvidence(d, t, correction ? t.outcome.completedBy : x.a.userId),
        422,
        'INVALID_DOCUMENT_REFERENCE',
      );
    }
    if (t.requiresDocumentUpload)
      ensure(evidence.length || docReason, 422, 'COMPLETION_DOC_REQUIRED');
    const incomplete = t.checklist.some((i) => !i.isDone),
      checkReason = b.incompleteChecklistReason
        ? clean(b.incompleteChecklistReason, 10, 500)
        : null;
    if (incomplete) ensure(checkReason, 422, 'INCOMPLETE_CHECKLIST_REASON_REQUIRED');
    if (!incomplete) ensure(!checkReason, 422, 'VALIDATION_FAILED');
    const now = new Date(),
      out = {
        summaryNote,
        uploadedDocIds: evidence,
        noDocumentReason: docReason,
        incompleteChecklistReason: checkReason,
        completedBy: correction ? t.outcome.completedBy : x.a.userId,
        completedAt: correction ? t.outcome.completedAt : now,
        revision: correction ? t.outcome.revision + 1 : 1,
      };
    await c('task_outcome_revisions').insertOne(
      {
        groupId: x.g,
        taskId: t._id,
        revision: out.revision,
        outcome: out,
        actorId: x.a.userId,
        reason: correction ? clean(b.reason, 1, 500) : 'INITIAL_COMPLETION',
        occurredAt: now,
      },
      opt(x.s),
    );
    const n = await change(x, 'tasks', t, { outcome: out, executionStatus: 'COMPLETED' });
    await invalidate(x, t);
    await timeline(
      x,
      correction ? 'TASK_CORRECTED' : 'TASK_COMPLETED',
      'TASK',
      n,
      correction ? 'Handover outcome corrected' : 'Handover completed',
    );
    await event(x, correction ? 'TASK_CORRECTED' : 'TASK_COMPLETED', 'TASK', n);
    return n;
  }
  task('/complete', 'post', 'COMPLETE_TASK', writable, (x, t, b) => outcome(x, t, b, false), {
    replayAuthorize: own,
  });
  task(
    '/correct',
    'post',
    'CORRECT_TASK',
    (x, t) =>
      ensure(
        x.member.role === 'PRIMARY_ADMIN' && t.executionStatus === 'COMPLETED' && t.outcome,
        403,
        'INSUFFICIENT_GROUP_ROLE',
      ),
    (x, t, b) => outcome(x, t, b, true),
  );
  task(
    '/cancel',
    'post',
    'CANCEL_TASK',
    (x, t) =>
      ensure(
        x.member.role === 'PRIMARY_ADMIN' ||
          (x.member.role === 'FAMILY_MEMBER' && same(t.createdBy, x.a.userId)),
        403,
        'INSUFFICIENT_GROUP_ROLE',
      ),
    async (x, t, b) => {
      open(t);
      const reason = clean(b.reason, 1, 500);
      const n = await change(x, 'tasks', t, {
        executionStatus: 'CANCELLED',
        cancelReason: reason,
        cancelledAt: new Date(),
        cancelledBy: x.a.userId,
      });
      await invalidate(x, t);
      await history(x, n, 'CANCELLED', t.assigneeId, reason);
      await notify(x, t.assigneeId, 'TASK_CANCELLED', n, n.version);
      await event(x, 'TASK_CANCELLED', 'TASK', n);
      return n;
    },
  );
  read('/groups/:groupId/tasks', async (req, a, s) => {
    const g = oid(req.params.groupId),
      { member } = await scope(a, g, s),
      x = { a, g, s, member, req },
      filter = {};
    if (member.role === 'CAREGIVER') filter.assigneeId = a.userId;
    if (req.query.assigneeId) {
      const u = oid(req.query.assigneeId);
      ensure(member.role !== 'CAREGIVER' || same(u, a.userId), 403, 'FORBIDDEN_RESOURCE_OWNER');
      filter.assigneeId = u;
    }
    for (const [k, values] of [
      ['assignmentStatus', ['UNASSIGNED', 'PENDING_ACCEPTANCE', 'ACCEPTED']],
      ['executionStatus', ['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']],
    ])
      if (req.query[k] !== undefined) {
        ensure(values.includes(req.query[k]), 400, 'INVALID_REQUEST');
        filter[k] = req.query[k];
      }
    if (req.query.from || req.query.to) {
      filter.scheduledAt = {};
      for (const [q, op] of [
        ['from', '$gte'],
        ['to', '$lt'],
      ])
        if (req.query[q]) {
          const d = new Date(req.query[q]);
          ensure(Number.isFinite(+d), 400, 'INVALID_REQUEST');
          filter.scheduledAt[op] = d;
        }
    }
    if (req.query.isOverdue !== undefined) {
      ensure(['true', 'false'].includes(req.query.isOverdue), 400, 'INVALID_REQUEST');
      const overdue = {
        executionStatus: { $nin: ['COMPLETED', 'CANCELLED'] },
        scheduledAt: { $lte: new Date(Date.now() - 7200000) },
      };
      filter.$and = [req.query.isOverdue === 'true' ? overdue : { $nor: [overdue] }];
    }
    return page(req, x, 'tasks', filter, 'scheduledAt', project, 'TaskPage');
  });
  read('/tasks/:taskId/notes', async (req, a, s) => {
    const t = await c('tasks').findOne({ _id: oid(req.params.taskId) }, opt(s));
    ensure(t, 404, 'RESOURCE_NOT_FOUND');
    const { member } = await scope(a, t.groupId, s);
    ensure(taskReadable(member.role, a.userId, t), 404, 'RESOURCE_NOT_FOUND');
    return page(
      req,
      { g: t.groupId, a, s, member, req },
      'task_notes',
      { taskId: t._id },
      'occurredAt',
      (r) => dto('TaskNote', r),
      'TaskNotePage',
    );
  });
}
