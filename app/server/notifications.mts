import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Router } from 'express';
import type { Filter } from 'mongodb';
import mongoose from 'mongoose';
import type {
  Auth,
  Authenticated,
  SessionCheck,
  Scope,
  Id,
  MemberRow,
  RequestContext,
} from './http-types.mts';
import { idText, isRecord, type TaskAccess } from './domain-types.mts';
import { oid, tx, type Database } from './db.mts';
import { Fault, ensure, taskReadable } from './rules.mts';
import { alertVisible, isHandoverAlert, type AlertTask } from './handover-alerts.mts';
import {
  currentReminder,
  reminderRoles,
  type ReminderDose,
  type ReminderRegimen,
} from './dose-reminders.mts';
import { dto, output } from './contracts.mts';
import {
  dateOrders,
  enumParam,
  listOrder,
  notificationStates,
  queryFingerprint,
} from './list-order.mts';
import { careService, manager, same, type VersionedResource } from './care-service.mts';
type NotificationRow = VersionedResource & {
  userId: Id;
  sourceId: Id;
  type: string;
  state: string;
  createdAt: Date;
  scheduleVersion?: number;
  assignmentVersion?: number;
};
function notificationRow(value: VersionedResource | null): NotificationRow {
  ensure(
    value &&
      value.userId instanceof mongoose.Types.ObjectId &&
      value.sourceId instanceof mongoose.Types.ObjectId &&
      typeof value.type === 'string' &&
      typeof value.state === 'string' &&
      value.createdAt instanceof Date,
    503,
    'DEPENDENCY_UNAVAILABLE',
  );
  return {
    ...value,
    userId: value.userId,
    sourceId: value.sourceId,
    type: value.type,
    state: value.state,
    createdAt: value.createdAt,
  };
}
export function mountNotifications(
  api: Router,
  db: Database,
  auth: Auth,
  scope: Scope,
  sessionCheck: SessionCheck,
) {
  const { c, opt, route, change, event } = careService(api, db, auth, scope);
  const configuredKey = process.env.JWT_SECRET;
  ensure(configuredKey, 503, 'DEPENDENCY_UNAVAILABLE');
  const key = configuredKey;
  async function visible(n: NotificationRow, x: Pick<RequestContext, 'a' | 'member' | 's'>) {
    if (!same(n.userId, x.a.userId)) return false;
    if (isHandoverAlert(n.type)) {
      const task = await c<AlertTask & { _id: Id; groupId: Id }>('tasks').findOne(
        { _id: n.sourceId, groupId: n.groupId },
        opt(x.s),
      );
      return (
        !!task &&
        alertVisible(
          {
            type: n.type,
            assignmentVersion: n.assignmentVersion,
            scheduleVersion: n.scheduleVersion,
          },
          task,
          { role: x.member.role, userId: x.a.userId },
        )
      );
    }
    if (n.type.startsWith('TASK_')) {
      const t = await c<TaskAccess & { _id: Id; groupId: Id }>('tasks').findOne(
        { _id: n.sourceId, groupId: n.groupId },
        opt(x.s),
      );
      return !!t && taskReadable(x.member.role, x.a.userId, t);
    }
    if (n.type === 'DOSE_REMINDER') {
      if (!reminderRoles.includes(x.member.role)) return false;
      const dose = await c<ReminderDose & { _id: Id; groupId: Id; medicationId: Id }>(
        'medication_logs',
      ).findOne({ _id: n.sourceId, groupId: n.groupId }, opt(x.s));
      if (!dose || dose.scheduleVersion !== n.scheduleVersion) return false;
      const regimen = await c<ReminderRegimen & { _id: Id; groupId: Id }>('medications').findOne(
        { _id: dose.medicationId, groupId: n.groupId },
        opt(x.s),
      );
      return currentReminder(dose, regimen);
    }
    if (n.type === 'DOSE_MISSED_ALERT') {
      return (
        manager(x.member) &&
        !!(await c<{ _id: Id; groupId: Id }>('medication_logs').findOne(
          { _id: n.sourceId, groupId: n.groupId },
          opt(x.s),
        ))
      );
    }
    return false;
  }
  function encode(a: Authenticated, query: string, r: NotificationRow) {
    const data = Buffer.from(
      JSON.stringify({
        u: idText(a.userId),
        q: query,
        at: r.createdAt.toISOString(),
        id: idText(r._id),
      }),
    ).toString('base64url');
    return data + '.' + createHmac('sha256', key).update(data).digest('base64url');
  }
  function decode(a: Authenticated, query: string, raw: unknown) {
    try {
      ensure(typeof raw === 'string' && raw.length <= 2000, 400, 'INVALID_CURSOR');
      const [p, sig, extra] = raw.split('.'),
        mac = createHmac('sha256', key).update(p).digest('base64url');
      ensure(
        !extra &&
          sig &&
          sig.length === mac.length &&
          timingSafeEqual(Buffer.from(sig), Buffer.from(mac)),
        400,
        'INVALID_CURSOR',
      );
      const x: unknown = JSON.parse(Buffer.from(p, 'base64url').toString());
      ensure(
        isRecord(x) && x.u === idText(a.userId) && x.q === query && typeof x.at === 'string',
        400,
        'INVALID_CURSOR',
      );
      const at = new Date(x.at);
      ensure(Number.isFinite(+at), 400, 'INVALID_CURSOR');
      return { at, id: oid(x.id) };
    } catch {
      throw new Fault(400, 'INVALID_CURSOR');
    }
  }
  api.get('/notifications', async (req, res) => {
    const a = await auth(req),
      limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
    ensure(Number.isInteger(limit) && limit >= 1 && limit <= 100, 400, 'INVALID_REQUEST');
    res.json(
      await tx(async (s) => {
        await sessionCheck(a, s);
        const q: Filter<NotificationRow> = { userId: a.userId },
          { order } = listOrder(req.query.sort, dateOrders('createdAt'), 'newest'),
          state = enumParam(req.query.state, notificationStates),
          query = queryFingerprint(req.query),
          past = order === -1 ? '$lt' : '$gt';
        if (state) q.state = state;
        if (req.query.cursor) {
          const x = decode(a, query, req.query.cursor);
          q.$or = [{ createdAt: { [past]: x.at } }, { createdAt: x.at, _id: { [past]: x.id } }];
        }
        const memberships = await c<MemberRow>('group_memberships')
          .find({ userId: a.userId, removedAt: null }, opt(s))
          .limit(101)
          .toArray();
        ensure(memberships.length <= 100, 503, 'DEPENDENCY_UNAVAILABLE');
        q.groupId = { $in: memberships.map((m) => m.groupId) };
        const rows = await c<NotificationRow>('notifications')
            .find(q, opt(s))
            .sort({ createdAt: order, _id: order })
            .limit(limit + 1)
            .toArray(),
          slice = rows.slice(0, limit),
          items: unknown[] = [],
          allowed = new Map<string, MemberRow | null>();
        for (const n of slice) {
          const k = idText(n.groupId);
          if (!allowed.has(k)) {
            try {
              const z = await scope(a, n.groupId, s);
              allowed.set(k, z.member);
            } catch (e) {
              if (!(e instanceof Fault) || ![403, 404].includes(e.status)) throw e;
              allowed.set(k, null);
            }
          }
          const member = allowed.get(k);
          if (member && (await visible(n, { a, s, member }))) items.push(dto('Notification', n));
        }
        return output('NotificationPage', {
          items,
          nextCursor:
            rows.length > limit && slice.length ? encode(a, query, slice[slice.length - 1]) : null,
        });
      }),
    );
  });
  route({
    path: '/notifications/:notificationId/read',
    operation: 'READ_NOTIFICATION',
    collection: 'notifications',
    param: 'notificationId',
    schema: 'Notification',
    body: false,
    project: (r) => dto('Notification', r),
    authorize: async (x, n) =>
      ensure(await visible(notificationRow(n), x), 404, 'RESOURCE_NOT_FOUND'),
    apply: async (x, row) => {
      const n = notificationRow(row);
      if (n.state !== 'UNREAD') return n;
      const next = await change(x, 'notifications', n, { state: 'READ', readAt: new Date() });
      await event(x, 'NOTIFICATION_CHANGED', 'NOTIFICATION', next);
      return next;
    },
  });
}
