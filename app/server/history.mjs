import { oid } from './db.mjs';
import { ensure, taskReadable } from './rules.mjs';
import { dto } from './contracts.mjs';
import { careService, manager, id, clean } from './care-service.mjs';
import { eventDetails } from './timeline-details.mjs';
import { canReadDocument } from './vault-rules.mjs';
export function mountHistory(api, db, auth, scope) {
  const { c, opt, read, page, route, event } = careService(api, db, auth, scope);
  read('/groups/:groupId/timeline', async (req, a, s) => {
    const g = oid(req.params.groupId),
      { member } = await scope(a, g, s),
      filter = {};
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
      ensure(types.includes(req.query.entryType), 400, 'INVALID_REQUEST');
      filter.entryType = req.query.entryType;
    }
    if (req.query.from || req.query.to) {
      filter.occurredAt = {};
      for (const [q, op] of [
        ['from', '$gte'],
        ['to', '$lt'],
      ])
        if (req.query[q]) {
          const d = new Date(req.query[q]);
          ensure(Number.isFinite(+d), 400, 'INVALID_REQUEST');
          filter.occurredAt[op] = d;
        }
    }
    const names = new Map();
    async function groupNameFor(userId) {
      if (!userId) return undefined;
      const key = String(userId);
      if (names.has(key)) return names.get(key);
      const membership = await c('group_memberships').findOne({ groupId: g, userId }, opt(s));
      const user = membership
        ? await c('users').findOne(
            { _id: userId, synthetic: true, disabledAt: null },
            { ...opt(s), projection: { name: 1 } },
          )
        : null;
      const name = user?.name;
      names.set(key, name);
      return name;
    }
    async function historical(collection, query, r, revisionField, timeField) {
      if (Number.isInteger(r.sourceRevision))
        return c(collection).findOne({ ...query, [revisionField]: r.sourceRevision }, opt(s));
      // Legacy entries lack a revision pointer. Match the latest revision at or before the event.
      // A tie is ambiguous, so omit details rather than show a later revision.
      const rows = await c(collection)
        .find({ ...query, [timeField]: { $lte: r.occurredAt } }, opt(s))
        .sort({ [timeField]: -1, [revisionField]: -1 })
        .limit(2)
        .toArray();
      if (!rows.length || (rows.length === 2 && +rows[0][timeField] === +rows[1][timeField]))
        return null;
      return rows[0];
    }
    return page(
      req,
      { a, g, s, member, req },
      'timeline_entries',
      filter,
      'occurredAt',
      async (r) => {
        if (!types.includes(r.entryType)) return null;
        let context = {};
        if (r.sourceType === 'TASK') {
          const t = await c('tasks').findOne({ _id: r.referenceId, groupId: g }, opt(s));
          if (!t || !taskReadable(member.role, a.userId, t)) return null;
          const rev = await historical(
            'task_outcome_revisions',
            { groupId: g, taskId: t._id },
            r,
            'revision',
            'occurredAt',
          );
          const compatible =
            rev && (r.entryType === 'TASK_COMPLETED' ? rev.revision === 1 : rev.revision > 1);
          context = {
            task: t,
            outcome: compatible ? rev.outcome : undefined,
            revisionReason: compatible ? rev.reason : undefined,
          };
        } else if (r.sourceType === 'MEDICATION') {
          if (!(await c('medications').findOne({ _id: r.referenceId, groupId: g }, opt(s))))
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
          const n = await c('emergency_notes').findOne({ _id: r.referenceId, groupId: g }, opt(s));
          if (!n) return null;
          r = { ...r, summary: n.text };
        } else if (r.sourceType === 'MEMBERSHIP') {
          const m = await c('group_memberships').findOne(
            { _id: r.referenceId, groupId: g },
            opt(s),
          );
          if (!m) return null;
          context = { memberName: await groupNameFor(m.userId), memberSnapshot: r.memberSnapshot };
        } else if (r.sourceType === 'DOCUMENT') {
          const d = await c('medical_documents').findOne(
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
            actorName: await groupNameFor(r.actorId),
          });
        } else if (r.sourceType === 'GROUP') {
          if (String(r.referenceId) !== String(g)) return null;
          context = { groupName: r.groupNameAtEvent };
        } else return null; // Document metadata remains fail-closed until vault authorization exists.
        const detail = eventDetails(r, context);
        return dto('Timeline', {
          ...r,
          ...(r.sourceType === 'MEMBERSHIP' ? { sourceType: 'GROUP', referenceId: g } : {}),
          ...detail,
          actorName: await groupNameFor(r.actorId),
        });
      },
      'TimelinePage',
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
    const filter = {};
    if (req.query.from || req.query.to) {
      filter.occurredAt = {};
      for (const [q, op] of [
        ['from', '$gte'],
        ['to', '$lt'],
      ])
        if (req.query[q]) {
          const d = new Date(req.query[q]);
          ensure(Number.isFinite(+d), 400, 'INVALID_REQUEST');
          filter.occurredAt[op] = d;
        }
    }
    return page(
      req,
      { a, g, s, member, req },
      'audit_logs',
      filter,
      'occurredAt',
      async (r) => {
        const m = r.actorId
          ? await c('group_memberships').findOne({ groupId: g, userId: r.actorId }, opt(s))
          : null;
        const u = m
          ? await c('users').findOne(
              { _id: r.actorId, synthetic: true, disabledAt: null },
              { ...opt(s), projection: { name: 1 } },
            )
          : null;
        return dto('Audit', { ...r, actorName: u?.name, metadata: r.metadata || {} });
      },
      'AuditPage',
    );
  });
}
