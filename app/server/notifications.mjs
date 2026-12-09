import { createHmac, timingSafeEqual } from 'node:crypto';
import { oid, tx } from './db.mjs';
import { Fault, ensure, taskReadable } from './rules.mjs';
import { dto, output } from './contracts.mjs';
import { careService, manager, same } from './care-service.mjs';
export function mountNotifications(api, db, auth, scope, sessionCheck) {
  const { c, opt, route, change, event } = careService(api, db, auth, scope);
  async function visible(n, x) {
    if (!same(n.userId, x.a.userId)) return false;
    if (n.type.startsWith('TASK_')) {
      const t = await c('tasks').findOne({ _id: n.sourceId, groupId: n.groupId }, opt(x.s));
      return !!t && taskReadable(x.member.role, x.a.userId, t);
    }
    if (n.type === 'DOSE_MISSED_ALERT') {
      return (
        manager(x.member) &&
        !!(await c('medication_logs').findOne({ _id: n.sourceId, groupId: n.groupId }, opt(x.s)))
      );
    }
    return false;
  }
  function encode(a, r) {
    const data = Buffer.from(
      JSON.stringify({ u: String(a.userId), at: r.createdAt.toISOString(), id: String(r._id) }),
    ).toString('base64url');
    return (
      data + '.' + createHmac('sha256', process.env.JWT_SECRET).update(data).digest('base64url')
    );
  }
  function decode(a, raw) {
    try {
      ensure(typeof raw === 'string' && raw.length <= 2000, 400, 'INVALID_CURSOR');
      const [p, sig, extra] = raw.split('.'),
        mac = createHmac('sha256', process.env.JWT_SECRET).update(p).digest('base64url');
      ensure(
        !extra &&
          sig &&
          sig.length === mac.length &&
          timingSafeEqual(Buffer.from(sig), Buffer.from(mac)),
        400,
        'INVALID_CURSOR',
      );
      const x = JSON.parse(Buffer.from(p, 'base64url').toString()),
        at = new Date(x.at);
      ensure(x.u === String(a.userId) && Number.isFinite(+at), 400, 'INVALID_CURSOR');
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
        const q = { userId: a.userId };
        if (req.query.cursor) {
          const x = decode(a, req.query.cursor);
          q.$or = [{ createdAt: { $lt: x.at } }, { createdAt: x.at, _id: { $lt: x.id } }];
        }
        const memberships = await c('group_memberships')
          .find({ userId: a.userId, removedAt: null }, opt(s))
          .limit(101)
          .toArray();
        ensure(memberships.length <= 100, 503, 'DEPENDENCY_UNAVAILABLE');
        q.groupId = { $in: memberships.map((m) => m.groupId) };
        const rows = await c('notifications')
            .find(q, opt(s))
            .sort({ createdAt: -1, _id: -1 })
            .limit(limit + 1)
            .toArray(),
          slice = rows.slice(0, limit),
          items = [],
          allowed = new Map();
        for (const n of slice) {
          const k = String(n.groupId);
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
          nextCursor: rows.length > limit ? encode(a, slice.at(-1)) : null,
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
    authorize: async (x, n) => ensure(await visible(n, x), 404, 'RESOURCE_NOT_FOUND'),
    apply: async (x, n) => {
      if (n.state !== 'UNREAD') return n;
      const next = await change(x, 'notifications', n, { state: 'READ', readAt: new Date() });
      await event(x, 'NOTIFICATION_CHANGED', 'NOTIFICATION', next);
      return next;
    },
  });
}
