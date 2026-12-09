import mongoose from 'mongoose';
import { randomUUID, createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { tx, oid } from './db.mjs';
import { Fault, ensure, canonical } from './rules.mjs';
import { input, output } from './contracts.mjs';
export const id = () => new mongoose.Types.ObjectId();
export const same = (a, b) => String(a) === String(b);
export const manager = (m) => ['PRIMARY_ADMIN', 'FAMILY_MEMBER'].includes(m.role);
export const terminal = (t) => ['COMPLETED', 'CANCELLED'].includes(t.executionStatus);
export const clean = (x, min = 1, max = 2000) => {
  ensure(
    typeof x === 'string' && x.trim().length >= min && x.trim().length <= max,
    422,
    'VALIDATION_FAILED',
  );
  return x.trim();
};
export function careService(api, db, auth, scope) {
  const c = (n) => db.collection(n),
    opt = (s) => ({ session: s });
  async function event(ctx, type, aggregate, r, meta = {}) {
    const { s, a, req, g } = ctx,
      now = new Date();
    await c('audit_logs').insertOne(
      {
        groupId: g,
        actorType: 'USER',
        actorId: a.userId,
        action: type,
        entityType: aggregate,
        entityId: r._id,
        requestId: req.requestId,
        metadata: meta,
        occurredAt: now,
        createdAt: now,
      },
      opt(s),
    );
    await c('outbox_events').insertOne(
      {
        eventId: randomUUID(),
        groupId: g,
        aggregateType: aggregate,
        aggregateId: r._id,
        aggregateVersion: r.version,
        eventType: type,
        actorType: 'USER',
        actorId: a.userId,
        correlationId: req.requestId,
        occurredAt: now,
        audiencePolicy: 'SOURCE_AUTHORIZED',
        state: 'PENDING',
        attempts: 0,
        nextAttemptAt: now,
      },
      opt(s),
    );
  }
  async function timeline(ctx, type, source, r, title) {
    await c('timeline_entries').insertOne(
      {
        groupId: ctx.g,
        entryType: type,
        sourceType: source,
        referenceId: r._id,
        title,
        ...(source === 'TASK' && r.outcome
          ? { sourceRevision: r.outcome.revision }
          : source === 'MEDICATION'
            ? { sourceRevision: r.scheduleVersion }
            : {}),
        actorId: ctx.a.userId,
        occurredAt: new Date(),
        createdAt: new Date(),
      },
      opt(ctx.s),
    );
  }
  async function notify(ctx, u, type, r, stamp) {
    if (
      !u ||
      !(await c('group_memberships').findOne(
        { groupId: ctx.g, userId: u, removedAt: null },
        opt(ctx.s),
      ))
    )
      return;
    const now = new Date(),
      dedupeKey = type + ':' + r._id + ':' + stamp;
    await c('notifications').updateOne(
      { userId: u, dedupeKey },
      {
        $setOnInsert: {
          groupId: ctx.g,
          type,
          sourceId: r._id,
          priority: 'NORMAL',
          state: 'UNREAD',
          deliveryState: 'PENDING',
          createdAt: now,
          updatedAt: now,
          version: 1,
        },
      },
      { ...opt(ctx.s), upsert: true },
    );
  }
  async function change(ctx, collection, row, patch, unset = {}) {
    const next = await c(collection).findOneAndUpdate(
      { _id: row._id, groupId: ctx.g, version: row.version },
      {
        $set: { ...patch, updatedAt: new Date(), updatedBy: ctx.a.userId },
        $inc: { version: 1 },
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
      },
      { ...opt(ctx.s), returnDocument: 'after' },
    );
    ensure(next, 409, 'VERSION_CONFLICT');
    return next;
  }
  function route({
    path,
    method = 'post',
    contract,
    operation,
    collection,
    param,
    schema,
    body = true,
    authorize,
    replayAuthorize = authorize,
    apply,
    project,
    status = 200,
  }) {
    api[method](path, async (req, res) => {
      if (body) input(contract, method, req.body);
      const a = await auth(req),
        k = req.get('Idempotency-Key'),
        match = req.get('If-Match');
      ensure(
        k && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(k),
        400,
        'INVALID_REQUEST',
      );
      if (param) ensure(match && /^"[1-9][0-9]{0,9}"$/.test(match), 400, 'INVALID_REQUEST');
      const h = createHash('sha256')
        .update(
          JSON.stringify(
            canonical({ params: req.params, body: req.body ?? null, match: match ?? null }),
          ),
        )
        .digest('hex');
      const result = await tx(async (s) => {
        const r = param
          ? await c(collection).findOne({ _id: oid(req.params[param]) }, opt(s))
          : null;
        if (param) ensure(r, 404, 'RESOURCE_NOT_FOUND');
        const g = r ? r.groupId : oid(req.params.groupId),
          { group, member } = await scope(a, g, s, true),
          ctx = { a, g, s, group, member, req };
        const q = { userId: a.userId, groupId: g, operation, key: k },
          prior = await c('idempotency_records').findOne(q, opt(s));
        if (prior) {
          await replayAuthorize(ctx, r);
          ensure(prior.requestHash === h, 409, 'IDEMPOTENCY_KEY_REUSED');
          const replay = await c(prior.responseCollection || collection).findOne(
            { _id: prior.responseRef, groupId: g },
            opt(s),
          );
          ensure(replay, 404, 'RESOURCE_NOT_FOUND');
          return project(replay, ctx);
        }
        await authorize(ctx, r);
        if (param) ensure(r.version === Number(match.slice(1, -1)), 409, 'VERSION_CONFLICT');
        const x = await apply(ctx, r, req.body ?? {});
        await c('idempotency_records').insertOne(
          {
            ...q,
            requestHash: h,
            responseRef: x._id,
            responseCollection: schema === 'Dose' ? 'medication_logs' : collection,
            responseVersion: x.version,
            statusCode: status,
            expiresAt: new Date(Date.now() + 30 * 86400000),
          },
          opt(s),
        );
        return project(x, ctx);
      });
      res.status(status).json(result);
    });
  }
  function read(path, fn) {
    api.get(path, async (req, res) => {
      const a = await auth(req);
      res.json(await tx((s) => fn(req, a, s)));
    });
  }
  function cursorEncode(binding, last) {
    const data = Buffer.from(JSON.stringify({ binding, last })).toString('base64url');
    return (
      data + '.' + createHmac('sha256', process.env.JWT_SECRET).update(data).digest('base64url')
    );
  }
  function cursorDecode(raw, binding) {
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
      const x = JSON.parse(Buffer.from(p, 'base64url').toString());
      ensure(x.binding === binding, 400, 'INVALID_CURSOR');
      return x.last;
    } catch {
      throw new Fault(400, 'INVALID_CURSOR');
    }
  }
  async function page(req, ctx, collection, filter, field, project, schema) {
    const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
    ensure(Number.isInteger(limit) && limit >= 1 && limit <= 100, 400, 'INVALID_REQUEST');
    const binding = JSON.stringify(
      canonical({
        user: String(ctx.a.userId),
        group: String(ctx.g),
        collection,
        params: req.params,
        query: Object.fromEntries(
          Object.entries(req.query).filter(([k]) => k !== 'cursor' && k !== 'limit'),
        ),
      }),
    );
    const q = { ...filter, groupId: ctx.g };
    if (req.query.cursor) {
      const last = cursorDecode(req.query.cursor, binding);
      const d = new Date(last.at);
      ensure(Number.isFinite(+d), 400, 'INVALID_CURSOR');
      q.$and = [
        ...(q.$and || []),
        { $or: [{ [field]: { $lt: d } }, { [field]: d, _id: { $lt: oid(last.id) } }] },
      ];
    }
    const rows = await c(collection)
        .find(q, opt(ctx.s))
        .sort({ [field]: -1, _id: -1 })
        .limit(limit + 1)
        .toArray(),
      slice = rows.slice(0, limit),
      items = [];
    for (const r of slice) {
      const p = await project(r, ctx);
      if (p) items.push(p);
    }
    const last = slice.at(-1);
    return output(schema, {
      items,
      nextCursor:
        rows.length > limit
          ? cursorEncode(binding, { at: last[field].toISOString(), id: String(last._id) })
          : null,
    });
  }
  return { c, opt, event, timeline, notify, change, route, read, page };
}
