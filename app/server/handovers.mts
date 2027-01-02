import mongoose from 'mongoose';
import type { Router } from 'express';
import type { Filter } from 'mongodb';
import type { Auth, Scope, Id, Session, RequestContext, MemberRow } from './http-types.mts';
import { isRecord, idText, type EvidenceDocument } from './domain-types.mts';
import { oid, type Database } from './db.mts';
import { ensure, taskReadable, taskWritable } from './rules.mts';
import { dateOrders, listOrder, taskOrders } from './list-order.mts';
import { dto } from './contracts.mts';
import { canReadDocument, validEvidence } from './vault-rules.mts';
import { placeInput } from './place-rules.mts';
import { noteCountsFromGroups, noteCountsOf, noteSeverities } from './note-rules.mts';
import {
  careService,
  id,
  same,
  manager,
  terminal,
  clean,
  type GroupResource,
  type VersionedResource,
} from './care-service.mts';
type StoredOutcome = { completedBy: Id; completedAt: Date; revision: number };
type StoredTask = VersionedResource & {
  assigneeId: Id | null;
  assignmentStatus: string;
  executionStatus: string;
  assignmentVersion: number;
  scheduleVersion: number;
  scheduledAt: Date;
  createdBy: Id;
  checklist: (Record<string, unknown> & { isDone: boolean })[];
  requiresDocumentUpload?: boolean;
  outcome?: StoredOutcome;
  noteCounts?: unknown;
  location?: unknown;
};
type Body = Record<string, unknown>;
type TaskPatch = Body & { scheduledAt?: Date };
type TaskAuthorize = (ctx: RequestContext, task: StoredTask) => unknown;
type TaskApply = (
  ctx: RequestContext,
  task: StoredTask,
  body: Body,
) => VersionedResource | Promise<VersionedResource>;
type RouteExtras = {
  project?: (row: VersionedResource, ctx: RequestContext) => unknown;
  replayAuthorize?: TaskAuthorize;
};
function body(value: unknown): Body {
  ensure(isRecord(value), 400, 'INVALID_REQUEST');
  return value;
}
function array(value: unknown): unknown[] {
  ensure(Array.isArray(value), 400, 'INVALID_REQUEST');
  return value;
}
function instant(value: unknown): Date {
  ensure(typeof value === 'string', 400, 'INVALID_REQUEST');
  const date = new Date(value);
  ensure(Number.isFinite(+date), 422, 'VALIDATION_FAILED');
  return date;
}
function taskRow(r: GroupResource | null): StoredTask {
  ensure(
    r &&
      typeof r.version === 'number' &&
      typeof r.assignmentVersion === 'number' &&
      typeof r.scheduleVersion === 'number' &&
      typeof r.assignmentStatus === 'string' &&
      typeof r.executionStatus === 'string' &&
      r.scheduledAt instanceof Date &&
      r.createdBy instanceof mongoose.Types.ObjectId &&
      (r.assigneeId === null || r.assigneeId instanceof mongoose.Types.ObjectId) &&
      Array.isArray(r.checklist),
    503,
    'DEPENDENCY_UNAVAILABLE',
  );
  const checklist: unknown[] = r.checklist;
  const items = checklist.map((item) => {
    ensure(isRecord(item) && typeof item.isDone === 'boolean', 503, 'DEPENDENCY_UNAVAILABLE');
    return { ...item, isDone: item.isDone };
  });
  let outcome: StoredOutcome | undefined;
  if (r.outcome !== undefined && r.outcome !== null) {
    ensure(
      isRecord(r.outcome) &&
        r.outcome.completedBy instanceof mongoose.Types.ObjectId &&
        r.outcome.completedAt instanceof Date &&
        typeof r.outcome.revision === 'number',
      503,
      'DEPENDENCY_UNAVAILABLE',
    );
    outcome = {
      ...r.outcome,
      completedBy: r.outcome.completedBy,
      completedAt: r.outcome.completedAt,
      revision: r.outcome.revision,
    };
  }
  return {
    ...r,
    version: r.version,
    assignmentVersion: r.assignmentVersion,
    scheduleVersion: r.scheduleVersion,
    assignmentStatus: r.assignmentStatus,
    executionStatus: r.executionStatus,
    scheduledAt: r.scheduledAt,
    createdBy: r.createdBy,
    assigneeId: r.assigneeId,
    checklist: items,
    ...(outcome ? { outcome } : {}),
    requiresDocumentUpload: r.requiresDocumentUpload === true,
  };
}
export function mountHandovers(
  api: Router,
  db: Database,
  auth: Auth,
  scope: Scope,
  taskDto: (task: GroupResource, role: string, session: Session) => Promise<unknown>,
) {
  const h = careService(api, db, auth, scope),
    { c, opt, event, timeline, notifyHandover, change, route, read, page } = h;
  const changeTask = async (
    x: RequestContext,
    collection: string,
    t: StoredTask,
    p: Body,
    unset: Record<string, '' | true | 1> = {},
  ) => taskRow(await change(x, collection, t, p, unset));
  const project = (row: GroupResource, x: RequestContext) => {
    const r = taskRow(row);
    ensure(taskReadable(x.member.role, x.a.userId, r), 404, 'RESOURCE_NOT_FOUND');
    return taskDto(r, x.member.role, x.s);
  };
  const manage = (x: RequestContext) => ensure(manager(x.member), 403, 'INSUFFICIENT_GROUP_ROLE');
  const own = (x: RequestContext, t: StoredTask) =>
    ensure(
      taskReadable(x.member.role, x.a.userId, t) &&
        same(t.assigneeId, x.a.userId) &&
        x.member.role !== 'CARE_RECIPIENT',
      403,
      'FORBIDDEN_RESOURCE_OWNER',
    );
  const writable = (x: RequestContext, t: StoredTask) =>
    ensure(taskWritable(x.member.role, x.a.userId, t), 403, 'FORBIDDEN_RESOURCE_OWNER');
  const open = (t: StoredTask) => ensure(!terminal(t), 409, 'INVALID_TRANSITION');
  const current = (t: StoredTask, b: Body) =>
    ensure(t.assignmentVersion === b.assignmentVersion, 409, 'ASSIGNMENT_CHANGED');
  async function eligible(x: RequestContext, u: Id) {
    const m = await c<MemberRow>('group_memberships').findOne(
      { groupId: x.g, userId: u, removedAt: null },
      opt(x.s),
    );
    ensure(
      m && ['PRIMARY_ADMIN', 'FAMILY_MEMBER', 'CAREGIVER'].includes(m.role),
      422,
      'INVALID_ASSIGNEE',
    );
  }
  async function history(
    x: RequestContext,
    t: StoredTask,
    action: string,
    assignee: Id | null,
    reason?: string | null,
  ) {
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
  /**
   * Notes on a task, counted by severity. A task keeps its counts as notes are added; for a task
   * from before that, they are counted once from its notes.
   */
  async function noteCounts(x: RequestContext, t: StoredTask): Promise<Record<string, number>> {
    if (isRecord(t.noteCounts)) return noteCountsOf(t.noteCounts);
    const rows = await c('task_notes')
      .aggregate<{ _id: unknown; n: number }>(
        [
          { $match: { groupId: x.g, taskId: t._id } },
          { $group: { _id: '$severity', n: { $sum: 1 } } },
        ],
        opt(x.s),
      )
      .toArray();
    return noteCountsFromGroups(rows);
  }
  async function invalidate(x: RequestContext, t: StoredTask) {
    await c('job_execution_records').updateMany(
      { groupId: x.g, resourceId: t._id, status: { $in: ['PENDING', 'RUNNING', 'FAILED'] } },
      { $set: { status: 'SUPERSEDED', updatedAt: new Date() } },
      opt(x.s),
    );
  }
  /** The fields of a request as they are stored; `stored` is the handover being edited. */
  async function fields(x: RequestContext, b: Body, stored?: StoredTask): Promise<TaskPatch> {
    const p: TaskPatch = {};
    for (const k of ['type', 'requiresDocumentUpload']) if (b[k] !== undefined) p[k] = b[k];
    if (b.title !== undefined) p.title = clean(b.title, 1, 200);
    if (b.description !== undefined) p.description = clean(b.description);
    if (b.scheduledAt !== undefined) p.scheduledAt = instant(b.scheduledAt);
    if (b.location) {
      const location = body(b.location);
      if (location.mapUrl) {
        ensure(typeof location.mapUrl === 'string', 400, 'INVALID_REQUEST');
        let u: URL | undefined;
        try {
          u = new URL(location.mapUrl);
        } catch {
          /* Invalid URLs are rejected below. */
        }
        ensure(u?.protocol === 'https:' && !u.username && !u.password, 422, 'VALIDATION_FAILED');
      }
      // The place id and pin are stored as place-rules.mts decides, never as they were sent.
      const { placeId: _placeId, pin: _pin, ...words } = location;
      p.location = {
        ...words,
        facilityName: clean(location.facilityName, 1, 200),
        ...placeInput(location, stored?.location, new Date()),
      };
    }
    if (b.prerequisiteDocIds !== undefined) {
      const ids = array(b.prerequisiteDocIds).map(oid);
      ensure(new Set(ids.map(idText)).size === ids.length, 422, 'VALIDATION_FAILED');
      for (const did of ids) {
        const d = await c<EvidenceDocument & { _id: Id; groupId: Id }>('medical_documents').findOne(
          { _id: did, groupId: x.g },
          opt(x.s),
        );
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
    apply: async (x, _, payload) => {
      const b = body(payload);
      const now = new Date(),
        assignee = b.assigneeId ? oid(b.assigneeId) : null;
      if (assignee) await eligible(x, assignee);
      const t = taskRow({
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
        checklist: array(b.checklist ?? []).map((i) => ({
          id: id(),
          label: clean(body(i).label, 1, 200),
          isDone: false,
          modifiedAt: now,
          modifiedBy: x.a.userId,
        })),
        createdBy: x.a.userId,
        createdAt: now,
        updatedAt: now,
        noteCounts: {},
        ...(assignee ? { assignedAt: now } : {}),
      });
      await c('tasks').insertOne(t, opt(x.s));
      if (assignee) await history(x, t, 'ASSIGNED', assignee);
      // The assignee is told it is theirs; the levels above the creator are told it exists.
      await notifyHandover(x, 'TASK_CREATED', t, t.assignmentVersion);
      await event(x, 'TASK_CREATED', 'TASK', t);
      return t;
    },
  });
  const task = (
    suffix: string,
    method: 'post' | 'patch',
    operation: string,
    authorize: TaskAuthorize,
    apply: TaskApply,
    extra: RouteExtras = {},
  ) =>
    route({
      ...base,
      param: 'taskId',
      path: '/tasks/:taskId' + suffix,
      contract: '/tasks/{taskId}' + suffix,
      method,
      operation,
      authorize: (x, row) => authorize(x, taskRow(row)),
      apply: (x, row, payload) => apply(x, taskRow(row), body(payload)),
      ...(extra.project ? { project: extra.project } : {}),
      ...(extra.replayAuthorize
        ? { replayAuthorize: (x, row) => extra.replayAuthorize?.(x, taskRow(row)) }
        : {}),
    });
  task('', 'patch', 'EDIT_TASK', manage, async (x, t, b) => {
    open(t);
    const p = await fields(x, b, t),
      rescheduled = p.scheduledAt && +p.scheduledAt !== +t.scheduledAt;
    if (rescheduled) {
      p.scheduleVersion = t.scheduleVersion + 1;
      p.reminderEligibleFrom = new Date();
      await invalidate(x, t);
    }
    const n = await changeTask(x, 'tasks', t, p);
    if (rescheduled) await notifyHandover(x, 'TASK_RESCHEDULED', n, n.scheduleVersion);
    await event(x, 'TASK_UPDATED', 'TASK', n);
    return n;
  });
  task('/assign', 'patch', 'ASSIGN_TASK', manage, async (x, t, b) => {
    open(t);
    const u = oid(b.assigneeId);
    // Reassigning to the member who already holds the handover would only reset their acceptance.
    ensure(!same(t.assigneeId, u), 422, 'SAME_ASSIGNEE');
    // Taking a handover away from someone needs a recorded reason; a first assignment does not.
    const reason = t.assigneeId ? clean(b.reason, 1, 500) : null;
    await eligible(x, u);
    await invalidate(x, t);
    const n = await changeTask(
      x,
      'tasks',
      t,
      {
        assigneeId: u,
        assignmentStatus: 'PENDING_ACCEPTANCE',
        executionStatus: 'NOT_STARTED',
        assignmentVersion: t.assignmentVersion + 1,
        assignedAt: new Date(),
        ...(reason ? { reassignReason: reason } : {}),
      },
      reason ? {} : { reassignReason: '' },
    );
    await history(x, n, t.assigneeId ? 'REASSIGNED' : 'ASSIGNED', u, reason);
    await notifyHandover(x, 'TASK_ASSIGNED', n, n.assignmentVersion, t.assigneeId);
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
      const accept = b.action === 'ACCEPT';
      // Accept only a pending assignment. Decline a pending or an accepted one: an assignee who
      // can no longer go hands it back, and it returns to the managers unassigned.
      ensure(
        t.assignmentStatus === 'PENDING_ACCEPTANCE' ||
          (!accept && t.assignmentStatus === 'ACCEPTED'),
        409,
        'INVALID_TRANSITION',
      );
      const n = await changeTask(
        x,
        'tasks',
        t,
        accept
          ? {
              assignmentStatus: 'ACCEPTED',
              reminderEligibleFrom: new Date(),
              executionStatus:
                Date.now() >= +t.scheduledAt - 7200000 ? 'IN_PROGRESS' : 'NOT_STARTED',
            }
          : {
              assignmentStatus: 'UNASSIGNED',
              assigneeId: null,
              executionStatus: 'NOT_STARTED',
              assignmentVersion: t.assignmentVersion + 1,
            },
        accept ? {} : { assignedAt: '', reassignReason: '' },
      );
      await history(
        x,
        n,
        accept ? 'ACCEPTED' : 'DECLINED',
        x.a.userId,
        accept ? null : clean(b.declineReason, 1, 500),
      );
      if (!accept) await invalidate(x, t);
      await notifyHandover(x, accept ? 'TASK_ACCEPTED' : 'TASK_DECLINED', n, n.version);
      await event(x, accept ? 'TASK_ACCEPTED' : 'TASK_DECLINED', 'TASK', n);
      return n;
    },
    {
      project: (r, x) => {
        if (
          body(x.req.body).action === 'DECLINE' &&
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
              noteCounts: {},
              reassignReason: undefined,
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
        client = instant(b.clientOccurredAt),
        severity = b.severity === undefined ? 'LOW' : b.severity;
      ensure(+client <= +now + 120000, 422, 'VALIDATION_FAILED');
      ensure(
        typeof severity === 'string' && noteSeverities.includes(severity),
        422,
        'VALIDATION_FAILED',
      );
      const counts = { ...(await noteCounts(x, t)) };
      counts[severity] = (counts[severity] ?? 0) + 1;
      await c('task_notes').insertOne(
        {
          groupId: x.g,
          taskId: t._id,
          authorId: x.a.userId,
          text: clean(b.text),
          severity,
          occurredAt: now,
          clientOccurredAt: client,
          createdAt: now,
        },
        opt(x.s),
      );
      const n = await changeTask(x, 'tasks', t, { noteCounts: counts });
      await notifyHandover(x, 'TASK_NOTE_ADDED', n, n.version);
      await event(x, 'TASK_NOTE_ADDED', 'TASK', n);
      return n;
    },
    { replayAuthorize: own },
  );
  async function outcome(x: RequestContext, t: StoredTask, b: Body, correction: boolean) {
    current(t, b);
    const summaryNote = clean(b.summaryNote, 8, 2000),
      docReason = b.noDocumentReason ? clean(b.noDocumentReason, 10, 500) : null;
    const evidence = array(b.uploadedDocIds).map(oid);
    const previous = t.outcome;
    ensure(!correction || previous, 409, 'INVALID_TRANSITION');
    ensure(
      new Set(evidence.map(idText)).size === evidence.length && !(evidence.length && docReason),
      422,
      'VALIDATION_FAILED',
    );
    for (const did of evidence) {
      const d = await c<EvidenceDocument & { _id: Id; groupId: Id }>('medical_documents').findOne(
        { _id: did, groupId: x.g },
        opt(x.s),
      );
      ensure(
        validEvidence(d, t, correction && previous ? previous.completedBy : x.a.userId),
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
        completedBy: correction && previous ? previous.completedBy : x.a.userId,
        completedAt: correction && previous ? previous.completedAt : now,
        revision: correction && previous ? previous.revision + 1 : 1,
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
    const n = await changeTask(x, 'tasks', t, { outcome: out, executionStatus: 'COMPLETED' });
    await invalidate(x, t);
    await timeline(
      x,
      correction ? 'TASK_CORRECTED' : 'TASK_COMPLETED',
      'TASK',
      n,
      correction ? 'Handover outcome corrected' : 'Handover completed',
    );
    await notifyHandover(x, correction ? 'TASK_CORRECTED' : 'TASK_COMPLETED', n, n.version);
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
      const n = await changeTask(x, 'tasks', t, {
        executionStatus: 'CANCELLED',
        cancelReason: reason,
        cancelledAt: new Date(),
        cancelledBy: x.a.userId,
      });
      await invalidate(x, t);
      await history(x, n, 'CANCELLED', t.assigneeId, reason);
      await notifyHandover(x, 'TASK_CANCELLED', n, n.version);
      await event(x, 'TASK_CANCELLED', 'TASK', n);
      return n;
    },
  );
  read('/groups/:groupId/tasks', async (req, a, s) => {
    const g = oid(req.params.groupId),
      { member } = await scope(a, g, s),
      x = { a, g, s, member, req },
      filter: Filter<GroupResource> = {};
    if (member.role === 'CAREGIVER') filter.assigneeId = a.userId;
    if (req.query.assigneeId) {
      const u = oid(req.query.assigneeId);
      ensure(member.role !== 'CAREGIVER' || same(u, a.userId), 403, 'FORBIDDEN_RESOURCE_OWNER');
      filter.assigneeId = u;
    }
    for (const [k, values] of [
      ['assignmentStatus', ['UNASSIGNED', 'PENDING_ACCEPTANCE', 'ACCEPTED']],
      ['executionStatus', ['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']],
      ['type', ['APPOINTMENT', 'ERRAND', 'LAB_TEST']],
    ] as [string, string[]][])
      if (req.query[k] !== undefined) {
        const value = req.query[k];
        ensure(typeof value === 'string' && values.includes(value), 400, 'INVALID_REQUEST');
        filter[k] = value;
      }
    if (req.query.from || req.query.to) {
      const range: { $gte?: Date; $lt?: Date } = {};
      for (const [q, op] of [
        ['from', '$gte'],
        ['to', '$lt'],
      ] as const)
        if (req.query[q]) {
          const d = instant(req.query[q]);
          range[op] = d;
        }
      filter.scheduledAt = range;
    }
    if (req.query.isOverdue !== undefined) {
      ensure(
        typeof req.query.isOverdue === 'string' && ['true', 'false'].includes(req.query.isOverdue),
        400,
        'INVALID_REQUEST',
      );
      const overdue = {
        executionStatus: { $nin: ['COMPLETED', 'CANCELLED'] },
        scheduledAt: { $lte: new Date(Date.now() - 7200000) },
      };
      filter.$and = [req.query.isOverdue === 'true' ? overdue : { $nor: [overdue] }];
    }
    const sort = listOrder(req.query.sort, taskOrders, 'scheduled-desc');
    return page(req, x, 'tasks', filter, sort.field, project, 'TaskPage', sort.order);
  });
  read('/tasks/:taskId/notes', async (req, a, s) => {
    const t = await c<StoredTask>('tasks').findOne({ _id: oid(req.params.taskId) }, opt(s));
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
      listOrder(req.query.sort, dateOrders('occurredAt'), 'newest').order,
    );
  });
}
