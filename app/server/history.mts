import mongoose from 'mongoose';
import { syntheticOnly } from './app-env.mts';
import type { Router, Request } from 'express';
import type { Filter } from 'mongodb';
import { oid, type Database } from './db.mts';
import type { Auth, Scope, Id, MemberRow, UserRow } from './http-types.mts';
import { isRecord, idText, type TaskAccess, type DocumentAccess } from './domain-types.mts';
import { ensure, taskReadable } from './rules.mts';
import { auditEntityTypes, dateOrders, enumParam, listOrder } from './list-order.mts';
import { dto } from './contracts.mts';
import { careService, manager, id, clean, type GroupResource } from './care-service.mts';
import { eventDetails } from './timeline-details.mts';
import { canReadDocument } from './vault-rules.mts';
type Details = NonNullable<Parameters<typeof eventDetails>[1]>;
type Revision = {
  _id: Id;
  groupId: Id;
  taskId?: Id;
  medicationId?: Id;
  revision?: number;
  scheduleVersion?: number;
  occurredAt?: Date;
  effectiveAt?: Date;
  outcome?: Details['outcome'];
  snapshot?: Details['medication'];
  reason?: string;
};
type HistoryTask = { _id: Id; groupId: Id } & TaskAccess & NonNullable<Details['task']>;
type HistoryDocument = {
  _id: Id;
  groupId: Id;
  title: string;
  summary?: string;
  category: string;
  documentDate: string;
  mimeType: string;
} & DocumentAccess;
function optionalId(value: unknown): Id | undefined {
  return value instanceof mongoose.Types.ObjectId ? value : undefined;
}
function dateFilter(req: Request): Filter<GroupResource> {
  const range: { $gte?: Date; $lt?: Date } = {};
  for (const [q, op] of [
    ['from', '$gte'],
    ['to', '$lt'],
  ] as const) {
    const value = req.query[q];
    if (value) {
      ensure(typeof value === 'string', 400, 'INVALID_REQUEST');
      const d = new Date(value);
      ensure(Number.isFinite(+d), 400, 'INVALID_REQUEST');
      range[op] = d;
    }
  }
  return Object.keys(range).length ? { occurredAt: range } : {};
}
export function mountHistory(api: Router, db: Database, auth: Auth, scope: Scope) {
  const { c, opt, read, page, route, event } = careService(api, db, auth, scope);
  read('/groups/:groupId/timeline', async (req, a, s) => {
    const g = oid(req.params.groupId),
      { member } = await scope(a, g, s),
      filter = dateFilter(req);
    const types = [
      'GROUP_CREATED',
      'MEMBER_JOINED',
      'MEMBER_REMOVED',
      'TASK_COMPLETED',
      'TASK_CORRECTED',
      'DOCUMENT_UPLOADED',
      'MEDICATION_STARTED',
      'MEDICATION_UPDATED',
      'MEDICATION_STOPPED',
      'EMERGENCY_NOTE',
    ];
    if (req.query.entryType) {
      ensure(
        typeof req.query.entryType === 'string' && types.includes(req.query.entryType),
        400,
        'INVALID_REQUEST',
      );
      filter.entryType = req.query.entryType;
    }
    const names = new Map<string, string | undefined>();
    async function groupNameFor(userId: Id | undefined | null) {
      if (!userId) return undefined;
      const key = idText(userId);
      if (names.has(key)) return names.get(key);
      const membership = await c<MemberRow>('group_memberships').findOne(
        { groupId: g, userId },
        opt(s),
      );
      const user = membership
        ? await c<UserRow>('users').findOne(
            { _id: userId, ...syntheticOnly(), disabledAt: null },
            { ...opt(s), projection: { name: 1 } },
          )
        : null;
      const name = user?.name;
      names.set(key, name);
      return name;
    }
    async function historical(
      collection: 'task_outcome_revisions' | 'medication_revisions',
      query: Filter<Revision>,
      r: { sourceRevision?: unknown; occurredAt: Date },
      revisionField: 'revision' | 'scheduleVersion',
      timeField: 'occurredAt' | 'effectiveAt',
    ) {
      if (Number.isInteger(r.sourceRevision))
        return c<Revision>(collection).findOne(
          { ...query, [revisionField]: r.sourceRevision },
          opt(s),
        );
      // Legacy entries lack a revision pointer. Match the latest revision at or before the event.
      // A tie is ambiguous, so omit details rather than show a later revision.
      const rows = await c<Revision>(collection)
        .find({ ...query, [timeField]: { $lte: r.occurredAt } }, opt(s))
        .sort({ [timeField]: -1, [revisionField]: -1 })
        .limit(2)
        .toArray();
      if (!rows.length) return null;
      const first = rows[0][timeField],
        second = rows[1]?.[timeField];
      if (
        !(first instanceof Date) ||
        (rows.length === 2 && second instanceof Date && +first === +second)
      )
        return null;
      return rows[0];
    }
    const sort = listOrder(req.query.sort, dateOrders('occurredAt'), 'newest');
    return page(
      req,
      { a, g, s, member, req },
      'timeline_entries',
      filter,
      sort.field,
      async (row) => {
        if (
          typeof row.entryType !== 'string' ||
          !types.includes(row.entryType) ||
          typeof row.sourceType !== 'string' ||
          !(row.referenceId instanceof mongoose.Types.ObjectId) ||
          !(row.occurredAt instanceof Date)
        )
          return null;
        const r = {
          ...row,
          entryType: row.entryType,
          sourceType: row.sourceType,
          referenceId: row.referenceId,
          occurredAt: row.occurredAt,
          summary: typeof row.summary === 'string' ? row.summary : undefined,
        };
        let context: Details = {};
        if (r.sourceType === 'TASK') {
          const t = await c<HistoryTask>('tasks').findOne(
            { _id: r.referenceId, groupId: g },
            opt(s),
          );
          if (!t || !taskReadable(member.role, a.userId, t)) return null;
          const rev = await historical(
            'task_outcome_revisions',
            { groupId: g, taskId: t._id },
            r,
            'revision',
            'occurredAt',
          );
          const compatible =
            rev &&
            typeof rev.revision === 'number' &&
            (r.entryType === 'TASK_COMPLETED' ? rev.revision === 1 : rev.revision > 1);
          context = {
            task: t,
            outcome: compatible ? rev.outcome : undefined,
            revisionReason: compatible ? rev.reason : undefined,
          };
        } else if (r.sourceType === 'MEDICATION') {
          if (
            !(await c<{ _id: Id; groupId: Id }>('medications').findOne(
              { _id: r.referenceId, groupId: g },
              opt(s),
            ))
          )
            return null;
          const rev = await historical(
            'medication_revisions',
            { groupId: g, medicationId: r.referenceId },
            r,
            'scheduleVersion',
            'effectiveAt',
          );
          const compatible =
            rev?.snapshot &&
            typeof rev.scheduleVersion === 'number' &&
            (r.entryType === 'MEDICATION_STARTED'
              ? rev.scheduleVersion === 1 && rev.snapshot.isActive === true
              : r.entryType === 'MEDICATION_STOPPED'
                ? rev.snapshot.isActive === false
                : rev.scheduleVersion > 1 && rev.snapshot.isActive === true);
          context = {
            medication: compatible ? rev.snapshot : undefined,
            revisionReason: compatible ? rev.reason : undefined,
          };
        } else if (r.sourceType === 'EMERGENCY_NOTE') {
          const n = await c<{ _id: Id; groupId: Id; text: string }>('emergency_notes').findOne(
            { _id: r.referenceId, groupId: g },
            opt(s),
          );
          if (!n) return null;
          r.summary = n.text;
        } else if (r.sourceType === 'MEMBERSHIP') {
          const m = await c<MemberRow>('group_memberships').findOne(
            { _id: r.referenceId, groupId: g },
            opt(s),
          );
          if (!m) return null;
          context = {
            memberName: await groupNameFor(m.userId),
            memberSnapshot: isRecord(row.memberSnapshot)
              ? {
                  role:
                    typeof row.memberSnapshot.role === 'string'
                      ? row.memberSnapshot.role
                      : undefined,
                  relationLabel:
                    typeof row.memberSnapshot.relationLabel === 'string'
                      ? row.memberSnapshot.relationLabel
                      : undefined,
                }
              : undefined,
          };
        } else if (r.sourceType === 'DOCUMENT') {
          const d = await c<HistoryDocument>('medical_documents').findOne(
            { _id: r.referenceId, groupId: g },
            opt(s),
          );
          if (!d || !canReadDocument(member.role, a.userId, d)) return null;
          return dto('Timeline', {
            ...r,
            sourceTitle: d.title,
            summary: d.summary,
            detailBasis: 'EVENT',
            details: [
              { label: 'Category', value: d.category.replaceAll('_', ' ') },
              { label: 'Document date', value: d.documentDate },
              { label: 'File type', value: d.mimeType },
            ],
            actorName: await groupNameFor(optionalId(row.actorId)),
          });
        } else if (r.sourceType === 'GROUP') {
          if (idText(r.referenceId) !== idText(g)) return null;
          context = {
            groupName: typeof row.groupNameAtEvent === 'string' ? row.groupNameAtEvent : undefined,
          };
        } else return null; // Document metadata remains fail-closed until vault authorization exists.
        const detail = eventDetails(r, context);
        return dto('Timeline', {
          ...r,
          ...(r.sourceType === 'MEMBERSHIP' ? { sourceType: 'GROUP', referenceId: g } : {}),
          ...detail,
          actorName: await groupNameFor(optionalId(row.actorId)),
        });
      },
      'TimelinePage',
      sort.order,
    );
  });
  route({
    path: '/groups/:groupId/emergency-notes',
    contract: '/groups/{groupId}/emergency-notes',
    operation: 'ADD_EMERGENCY_NOTE',
    collection: 'timeline_entries',
    schema: 'Timeline',
    status: 201,
    project: (r) => dto('Timeline', r),
    authorize: (x) => ensure(manager(x.member), 403, 'INSUFFICIENT_GROUP_ROLE'),
    apply: async (x, _, b) => {
      ensure(isRecord(b), 400, 'INVALID_REQUEST');
      const now = new Date(),
        n = {
          _id: id(),
          groupId: x.g,
          text: clean(b.text),
          createdBy: x.a.userId,
          createdAt: now,
          version: 1,
        };
      await c('emergency_notes').insertOne(n, opt(x.s));
      const t = {
        _id: id(),
        groupId: x.g,
        entryType: 'EMERGENCY_NOTE',
        sourceType: 'EMERGENCY_NOTE',
        referenceId: n._id,
        title: 'Emergency coordination note',
        summary: n.text,
        actorId: x.a.userId,
        occurredAt: now,
        createdAt: now,
        version: 1,
      };
      await c('timeline_entries').insertOne(t, opt(x.s));
      await event(x, 'EMERGENCY_NOTE_CREATED', 'TIMELINE', t);
      return t;
    },
  });
  read('/groups/:groupId/audit-logs', async (req, a, s) => {
    const g = oid(req.params.groupId),
      { member } = await scope(a, g, s);
    ensure(manager(member), 403, 'INSUFFICIENT_GROUP_ROLE');
    const filter = dateFilter(req);
    const entityType = enumParam(req.query.entityType, auditEntityTypes);
    if (entityType) filter.entityType = entityType;
    const sort = listOrder(req.query.sort, dateOrders('occurredAt'), 'newest');
    // Most rows share a handful of actors: look each one up once per request, not once per
    // row (a page of 30 rows otherwise costs up to 60 round trips and can outlast the client's
    // request timeout).
    const names = new Map<string, string | undefined>();
    async function actorName(actorId: Id | undefined | null) {
      if (!actorId) return undefined;
      const key = idText(actorId);
      if (names.has(key)) return names.get(key);
      const m = await c<MemberRow>('group_memberships').findOne(
        { groupId: g, userId: actorId },
        opt(s),
      );
      const u = m
        ? await c<UserRow>('users').findOne(
            { _id: actorId, ...syntheticOnly(), disabledAt: null },
            { ...opt(s), projection: { name: 1 } },
          )
        : null;
      names.set(key, u?.name);
      return u?.name;
    }
    return page(
      req,
      { a, g, s, member, req },
      'audit_logs',
      filter,
      sort.field,
      async (r) =>
        dto('Audit', {
          ...r,
          actorName: await actorName(optionalId(r.actorId)),
          metadata: r.metadata || {},
        }),
      'AuditPage',
      sort.order,
    );
  });
}
