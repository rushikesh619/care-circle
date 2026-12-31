import { loadKeyring, macSign, macValid } from './keys.mts';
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
  Session,
} from './http-types.mts';
import { idText, isRecord } from './domain-types.mts';
import { oid, tx, type Database } from './db.mts';
import { Fault, ensure } from './rules.mts';
import { syntheticOnly } from './app-env.mts';
import {
  inboxEntries,
  notificationSource,
  type NotificationSource,
} from './notification-visibility.mts';
import { dto, output } from './contracts.mts';
import {
  dateOrders,
  enumParam,
  listOrder,
  notificationStates,
  queryFingerprint,
} from './list-order.mts';
import { careService, type VersionedResource } from './care-service.mts';
type NotificationRow = VersionedResource & {
  userId: Id;
  sourceId: Id;
  type: string;
  state: string;
  createdAt: Date;
  scheduleVersion?: number;
  assignmentVersion?: number;
  /** Who made the change, and for an assignment who now holds the handover. */
  actorId?: Id;
  subjectId?: Id;
};
type VisibleRow = { n: NotificationRow; source: NotificationSource };
/** The stored fields mark-all-read filters on and changes. */
type ReadState = {
  _id: Id;
  userId: Id;
  groupId: Id;
  sourceId: Id;
  state: string;
  version: number;
  readAt?: Date;
  updatedAt?: Date;
};
/** How many of the newest unread notifications the unread count looks at. */
export const UNREAD_SCAN = 50;
const memberId = (value: unknown) => (value instanceof mongoose.Types.ObjectId ? value : undefined);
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
    actorId: memberId(value.actorId),
    subjectId: memberId(value.subjectId),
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
  const ring = () => loadKeyring();
  const source = (n: NotificationRow, x: Pick<RequestContext, 'a' | 'member' | 's'>) =>
    notificationSource(db, n, { userId: x.a.userId, role: x.member.role }, x.s);
  /** The circles the account is an active member of; notifications of any other are ignored. */
  async function activeGroups(a: Authenticated, s: Session) {
    const memberships = await c<MemberRow>('group_memberships')
      .find({ userId: a.userId, removedAt: null }, opt(s))
      .limit(101)
      .toArray();
    ensure(memberships.length <= 100, 503, 'DEPENDENCY_UNAVAILABLE');
    return memberships.map((m) => m.groupId);
  }
  /**
   * The rows this account may still see, each with what it is about. Access to a circle is
   * resolved once; a circle the account can no longer read hides all its notifications.
   */
  async function visibleRows(a: Authenticated, s: Session, rows: NotificationRow[]) {
    const allowed = new Map<string, MemberRow | null>(),
      result: VisibleRow[] = [];
    for (const row of rows) {
      const n = notificationRow(row),
        k = idText(n.groupId);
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
      if (!member) continue;
      const about = await source(n, { a, s, member });
      if (about) result.push({ n, source: about });
    }
    return result;
  }
  /**
   * Display names of the people a page of notifications mentions, keyed by circle and user.
   * A name is given only for someone who is still an active member of that circle.
   */
  async function memberNames(s: Session, rows: VisibleRow[]) {
    const names = new Map<string, string>(),
      groups = new Map<string, Id>(),
      people = new Map<string, Id>();
    for (const { n } of rows)
      for (const u of [n.actorId, n.subjectId])
        if (u) {
          groups.set(idText(n.groupId), n.groupId);
          people.set(idText(u), u);
        }
    if (!people.size) return names;
    // One after the other: a transaction's session cannot run two operations at once.
    const memberships = await c<MemberRow>('group_memberships')
      .find(
        {
          groupId: { $in: [...groups.values()] },
          userId: { $in: [...people.values()] },
          removedAt: null,
        },
        opt(s),
      )
      .toArray();
    const users = await c<{
      _id: Id;
      name?: unknown;
      disabledAt?: Date | null;
      synthetic?: boolean;
    }>('users')
      .find(
        { _id: { $in: [...people.values()] }, ...syntheticOnly(), disabledAt: null },
        { ...opt(s), projection: { name: 1 } },
      )
      .toArray();
    const byUser = new Map(users.map((u) => [idText(u._id), u.name]));
    for (const m of memberships) {
      const name = byUser.get(idText(m.userId));
      if (typeof name === 'string' && name)
        names.set(idText(m.groupId) + ':' + idText(m.userId), name.slice(0, 200));
    }
    return names;
  }
  /** The wire form: the stored notification plus what it is about and who is involved. */
  function project({ n, source: about }: VisibleRow, names: Map<string, string>) {
    const named = (u: Id | undefined) =>
        u ? names.get(idText(n.groupId) + ':' + idText(u)) : undefined,
      actorName = about.applicantName?.slice(0, 200) ?? named(n.actorId),
      subjectName = named(n.subjectId);
    return dto('Notification', {
      ...n,
      sourceType: about.type,
      // Only a handover is identified, so the inbox can open it. Doses stay unidentified.
      sourceId: about.type === 'TASK' ? n.sourceId : undefined,
      sourceTitle: about.title?.slice(0, 200),
      actorName,
      // The subject is identified only while they are still a member of the circle.
      subjectId: subjectName ? n.subjectId : undefined,
      subjectName,
    });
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
    return data + '.' + macSign(ring(), 'cursor', data);
  }
  function decode(a: Authenticated, query: string, raw: unknown) {
    try {
      ensure(typeof raw === 'string' && raw.length <= 2000, 400, 'INVALID_CURSOR');
      const [p, sig, extra] = raw.split('.');
      ensure(!extra && macValid(ring(), 'cursor', p, sig), 400, 'INVALID_CURSOR');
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
        q.groupId = { $in: await activeGroups(a, s) };
        const rows = await c<NotificationRow>('notifications')
            .find(q, opt(s))
            .sort({ createdAt: order, _id: order })
            .limit(limit + 1)
            .toArray(),
          slice = rows.slice(0, limit),
          shown = await visibleRows(a, s, slice),
          names = await memberNames(s, shown);
        return output('NotificationPage', {
          items: shown.map((row) => project(row, names)),
          nextCursor:
            rows.length > limit && slice.length ? encode(a, query, slice[slice.length - 1]) : null,
        });
      }),
    );
  });
  // How many unread entries the account finds in its inbox, for the header badge: unread updates
  // about the same handover are one entry there and count once. Looks at the newest UNREAD_SCAN
  // unread rows; `capped` says older unread rows were not counted.
  api.get('/notifications/unread-count', async (req, res) => {
    const a = await auth(req);
    res.json(
      await tx(async (s) => {
        await sessionCheck(a, s);
        const rows = await c<NotificationRow>('notifications')
          .find(
            { userId: a.userId, state: 'UNREAD', groupId: { $in: await activeGroups(a, s) } },
            opt(s),
          )
          .sort({ createdAt: -1, _id: -1 })
          .limit(UNREAD_SCAN + 1)
          .toArray();
        return output('NotificationUnreadCount', {
          count: inboxEntries(await visibleRows(a, s, rows.slice(0, UNREAD_SCAN))),
          capped: rows.length > UNREAD_SCAN,
        });
      }),
    );
  });
  // Marks every unread notification of the account as read, including ones that are no longer
  // shown, so stale rows stop counting. Repeating the call changes nothing more.
  api.post('/notifications/read-all', async (req, res) => {
    const a = await auth(req),
      // With sourceId, only the notifications about that one record (a handover's updates).
      about = req.query.sourceId === undefined ? null : oid(req.query.sourceId);
    res.json(
      await tx(async (s) => {
        await sessionCheck(a, s);
        const now = new Date(),
          result = await c<ReadState>('notifications').updateMany(
            {
              userId: a.userId,
              state: 'UNREAD',
              groupId: { $in: await activeGroups(a, s) },
              ...(about ? { sourceId: about } : {}),
            },
            { $set: { state: 'READ', readAt: now, updatedAt: now }, $inc: { version: 1 } },
            opt(s),
          );
        if (result.modifiedCount)
          await c('audit_logs').insertOne(
            {
              groupId: null,
              actorType: 'USER',
              actorId: a.userId,
              action: 'NOTIFICATIONS_READ_ALL',
              entityType: 'USER',
              entityId: a.userId,
              requestId: req.requestId,
              metadata: { count: result.modifiedCount },
              occurredAt: now,
              createdAt: now,
            },
            opt(s),
          );
        return output('NotificationReadAll', { updated: result.modifiedCount });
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
    // The acknowledgement carries the stored state only; the inbox list gives the details.
    project: (r) => dto('Notification', { ...r, sourceId: undefined, subjectId: undefined }),
    authorize: async (x, n) =>
      ensure(await source(notificationRow(n), x), 404, 'RESOURCE_NOT_FOUND'),
    apply: async (x, row) => {
      const n = notificationRow(row);
      if (n.state !== 'UNREAD') return n;
      const next = await change(x, 'notifications', n, { state: 'READ', readAt: new Date() });
      await event(x, 'NOTIFICATION_CHANGED', 'NOTIFICATION', next);
      return next;
    },
  });
}
