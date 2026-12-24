import mongoose from 'mongoose';
import type { Router, Request } from 'express';
import type { Document, Filter } from 'mongodb';
import type {
  Auth,
  Authenticated,
  Id,
  MemberRow,
  Session,
  Scope,
  RequestContext,
} from './http-types.mts';
import { idText, sameId, isRecord } from './domain-types.mts';
import { randomUUID, createHash } from 'node:crypto';
import { loadKeyring, macSign, macValid } from './keys.mts';
import { tx, oid, type Database } from './db.mts';
import { Fault, ensure, canonical } from './rules.mts';
import { input, output } from './contracts.mts';
import {
  handoverRecipients,
  wantsAllUpdates,
  type HandoverEvent,
} from './notification-recipients.mts';
export const id = () => new mongoose.Types.ObjectId();
export const same = sameId;
export const manager = (m: { role: string }) => ['PRIMARY_ADMIN', 'FAMILY_MEMBER'].includes(m.role);
export const terminal = (t: { executionStatus: string }) =>
  ['COMPLETED', 'CANCELLED'].includes(t.executionStatus);
export const clean = (x: unknown, min = 1, max = 2000) => {
  ensure(
    typeof x === 'string' && x.trim().length >= min && x.trim().length <= max,
    422,
    'VALIDATION_FAILED',
  );
  return x.trim();
};
export type GroupResource = { _id: Id; groupId: Id } & Record<string, unknown>;
export type VersionedResource = GroupResource & { version: number };
type ResourceRef = { _id: Id; version: number };
type TimelineRef = { _id: Id; outcome?: { revision: number }; scheduleVersion?: number };
type NotifiableTask = { _id: Id; createdBy: Id; assigneeId: Id | null; type?: unknown };
type IdempotencyRow = {
  _id?: Id;
  userId: Id;
  groupId: Id;
  operation: string;
  key: string;
  requestHash: string;
  responseRef: Id;
  responseCollection?: string;
  responseVersion: number;
  statusCode: number;
  expiresAt: Date;
};
type RouteOptions = {
  path: string;
  method?: 'post' | 'patch' | 'put' | 'delete';
  contract?: string;
  operation: string;
  collection: string;
  param?: string;
  schema: string;
  body?: boolean;
  authorize: (ctx: RequestContext, row: VersionedResource | null) => unknown;
  replayAuthorize?: (ctx: RequestContext, row: VersionedResource | null) => unknown;
  apply: (
    ctx: RequestContext,
    row: VersionedResource | null,
    body: unknown,
  ) => VersionedResource | Promise<VersionedResource>;
  project: (row: VersionedResource, ctx: RequestContext) => unknown;
  status?: number;
};
export function careService(api: Router, db: Database, auth: Auth, scope: Scope) {
  const c = <T extends Document>(n: string) => db.collection<T>(n),
    opt = (s: Session) => ({ session: s });
  const ring = () => loadKeyring();

  async function event(
    ctx: RequestContext,
    type: string,
    aggregate: string,
    r: ResourceRef,
    meta: Record<string, unknown> = {},
  ) {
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
  async function timeline(
    ctx: RequestContext,
    type: string,
    source: string,
    r: TimelineRef,
    title: string,
  ) {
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
  /**
   * Tells the right members about a change to a handover (see notification-recipients.mts):
   * up the role hierarchy from the person who made the change, plus the handover's creator and
   * assignee, and never the person themselves. Each row records who made the change and, for an
   * assignment, who now holds the handover.
   */
  async function notifyHandover(
    ctx: RequestContext,
    type: HandoverEvent,
    task: NotifiableTask,
    stamp: number | string,
    previousAssigneeId: Id | null = null,
  ) {
    const members = await c<MemberRow>('group_memberships')
      .find({ groupId: ctx.g, removedAt: null }, opt(ctx.s))
      .limit(200)
      .toArray();
    const careRecipients = members.filter((m) => m.role === 'CARE_RECIPIENT').map((m) => m.userId),
      optedIn = new Set<string>();
    if (careRecipients.length)
      for (const u of await c<{ _id: Id; notificationPreferences?: unknown }>('users')
        .find(
          { _id: { $in: careRecipients } },
          { ...opt(ctx.s), projection: { notificationPreferences: 1 } },
        )
        .toArray())
        if (wantsAllUpdates(u.notificationPreferences)) optedIn.add(idText(u._id));
    const recipients = handoverRecipients(
      {
        type,
        actorId: ctx.a.userId,
        actorRole: ctx.member.role,
        task: { createdBy: task.createdBy, assigneeId: task.assigneeId, type: task.type },
        previousAssigneeId,
      },
      members.map((m) => ({
        userId: m.userId,
        role: m.role,
        allUpdates: optedIn.has(idText(m.userId)),
      })),
    );
    const now = new Date(),
      subject =
        (type === 'TASK_ASSIGNED' || type === 'TASK_CREATED') && task.assigneeId
          ? { subjectId: task.assigneeId }
          : {};
    for (const r of recipients)
      await c('notifications').updateOne(
        { userId: r.userId, dedupeKey: r.type + ':' + idText(task._id) + ':' + stamp },
        {
          $setOnInsert: {
            groupId: ctx.g,
            type: r.type,
            sourceId: task._id,
            actorId: ctx.a.userId,
            ...subject,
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
  async function change(
    ctx: RequestContext,
    collection: string,
    row: VersionedResource,
    patch: Record<string, unknown>,
    unset: Record<string, '' | true | 1> = {},
  ) {
    const next = await c<{ _id: Id; groupId: Id; version: number }>(collection).findOneAndUpdate(
      { _id: row._id, groupId: ctx.g, version: row.version },
      {
        $set: { ...patch, updatedAt: new Date(), updatedBy: ctx.a.userId },
        $inc: { version: 1 },
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
      },
      { ...opt(ctx.s), returnDocument: 'after', includeResultMetadata: false },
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
  }: RouteOptions) {
    api[method](path, async (req, res) => {
      const payload: unknown = req.body;
      if (body) {
        ensure(contract, 503, 'DEPENDENCY_UNAVAILABLE');
        input(contract, method, payload);
      }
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
            canonical({ params: req.params, body: payload ?? null, match: match ?? null }),
          ),
        )
        .digest('hex');
      const result = await tx(async (s) => {
        const r = param
          ? await c<VersionedResource>(collection).findOne({ _id: oid(req.params[param]) }, opt(s))
          : null;
        if (param) ensure(r, 404, 'RESOURCE_NOT_FOUND');
        const g = r ? r.groupId : oid(req.params.groupId),
          { group, member } = await scope(a, g, s, true),
          ctx = { a, g, s, group, member, req };
        const q = { userId: a.userId, groupId: g, operation, key: k },
          prior = await c<IdempotencyRow>('idempotency_records').findOne(q, opt(s));
        if (prior) {
          await replayAuthorize(ctx, r);
          ensure(prior.requestHash === h, 409, 'IDEMPOTENCY_KEY_REUSED');
          const replay = await c<VersionedResource>(prior.responseCollection || collection).findOne(
            { _id: prior.responseRef, groupId: g },
            opt(s),
          );
          ensure(replay, 404, 'RESOURCE_NOT_FOUND');
          return project(replay, ctx);
        }
        await authorize(ctx, r);
        if (param)
          ensure(r && match && r.version === Number(match.slice(1, -1)), 409, 'VERSION_CONFLICT');
        const x = await apply(ctx, r, payload ?? {});
        await c<IdempotencyRow>('idempotency_records').insertOne(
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
  function read(
    path: string,
    fn: (req: Request, actor: Authenticated, session: Session) => Promise<unknown>,
  ) {
    api.get(path, async (req, res) => {
      const a = await auth(req);
      res.json(await tx((s) => fn(req, a, s)));
    });
  }
  function cursorEncode(binding: string, last: { at: string; id: string }) {
    const data = Buffer.from(JSON.stringify({ binding, last })).toString('base64url');
    return data + '.' + macSign(ring(), 'cursor', data);
  }
  function cursorDecode(raw: unknown, binding: string): { at: string; id: string } {
    try {
      ensure(typeof raw === 'string' && raw.length <= 2000, 400, 'INVALID_CURSOR');
      const [p, sig, extra] = raw.split('.');
      ensure(!extra && macValid(ring(), 'cursor', p, sig), 400, 'INVALID_CURSOR');
      const x: unknown = JSON.parse(Buffer.from(p, 'base64url').toString());
      ensure(
        isRecord(x) &&
          x.binding === binding &&
          isRecord(x.last) &&
          typeof x.last.at === 'string' &&
          typeof x.last.id === 'string',
        400,
        'INVALID_CURSOR',
      );
      return { at: x.last.at, id: x.last.id };
    } catch {
      throw new Fault(400, 'INVALID_CURSOR');
    }
  }
  async function page(
    req: Request,
    ctx: RequestContext,
    collection: string,
    filter: Filter<GroupResource>,
    field: string,
    project: (row: GroupResource, ctx: RequestContext) => unknown,
    schema: string,
    order: 1 | -1 = -1,
  ) {
    // field '_id' orders by creation (ObjectIds are time-ordered); otherwise by a Date field,
    // with _id as tie-breaker. The query (including any sort choice) is bound into the cursor.
    const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
    ensure(Number.isInteger(limit) && limit >= 1 && limit <= 100, 400, 'INVALID_REQUEST');
    const binding = JSON.stringify(
      canonical({
        user: idText(ctx.a.userId),
        group: idText(ctx.g),
        collection,
        params: req.params,
        query: Object.fromEntries(
          Object.entries(req.query).filter(([k]) => k !== 'cursor' && k !== 'limit'),
        ),
      }),
    );
    const q: Filter<GroupResource> = { ...filter, groupId: ctx.g };
    const past = order === -1 ? '$lt' : '$gt';
    if (req.query.cursor) {
      const last = cursorDecode(req.query.cursor, binding);
      if (field === '_id') q.$and = [...(q.$and || []), { _id: { [past]: oid(last.id) } }];
      else {
        const d = new Date(last.at);
        ensure(Number.isFinite(+d), 400, 'INVALID_CURSOR');
        q.$and = [
          ...(q.$and || []),
          { $or: [{ [field]: { [past]: d } }, { [field]: d, _id: { [past]: oid(last.id) } }] },
        ];
      }
    }
    const rows = await c<GroupResource>(collection)
        .find(q, opt(ctx.s))
        .sort(field === '_id' ? { _id: order } : { [field]: order, _id: order })
        .limit(limit + 1)
        .toArray(),
      slice = rows.slice(0, limit),
      items: unknown[] = [];
    for (const r of slice) {
      const p = await project(r, ctx);
      if (p) items.push(p);
    }
    const last = slice.at(-1);
    let nextCursor: string | null = null;
    if (rows.length > limit) {
      ensure(last, 503, 'DEPENDENCY_UNAVAILABLE');
      const at = field === '_id' ? null : last[field];
      ensure(field === '_id' || at instanceof Date, 503, 'DEPENDENCY_UNAVAILABLE');
      nextCursor = cursorEncode(binding, {
        at: at instanceof Date ? at.toISOString() : idText(last._id),
        id: idText(last._id),
      });
    }
    return output(schema, { items, nextCursor });
  }
  return { c, opt, event, timeline, notifyHandover, change, route, read, page };
}
