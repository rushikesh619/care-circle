import { createHash } from 'node:crypto';
import { syntheticOnly } from './app-env.mts';
import { loadKeyring, macSign, macValid, type Keyring } from './keys.mts';
import type { Router } from 'express';
import type { Filter } from 'mongodb';
import mongoose from 'mongoose';
import type { Auth, Id, Scope, SessionCheck, SessionRow, UserRow } from './http-types.mts';
import { oid, tx, type Database } from './db.mts';
import { canonical, ensure, Fault } from './rules.mts';
import { input, dto, output } from './contracts.mts';
import { isRecord, idText } from './domain-types.mts';
import {
  dateOrders,
  enumParam,
  listOrder,
  privacyStatuses,
  privacyTypes,
  queryFingerprint,
} from './list-order.mts';
import { buildExport, exportState, type PrivacyRow } from './privacy-fulfilment.mts';

export function privacyCursor(
  ring: Keyring,
  userId: string,
  query: string,
  row: { requestedAt: Date; _id: Id },
) {
  const payload = Buffer.from(
    JSON.stringify({ userId, query, at: row.requestedAt.toISOString(), id: idText(row._id) }),
  ).toString('base64url');
  return payload + '.' + macSign(ring, 'cursor', 'privacy:' + payload);
}
export function readPrivacyCursor(ring: Keyring, userId: string, query: string, cursor: unknown) {
  try {
    ensure(typeof cursor === 'string' && cursor.length <= 2000, 400, 'INVALID_CURSOR');
    const [payload, signature, extra] = cursor.split('.');
    ensure(
      !extra && macValid(ring, 'cursor', 'privacy:' + payload, signature),
      400,
      'INVALID_CURSOR',
    );
    const data: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString());
    ensure(
      isRecord(data) &&
        data.userId === userId &&
        data.query === query &&
        typeof data.at === 'string',
      400,
      'INVALID_CURSOR',
    );
    const at = new Date(data.at);
    ensure(Number.isFinite(+at), 400, 'INVALID_CURSOR');
    return { at, id: oid(data.id) };
  } catch {
    throw new Fault(400, 'INVALID_CURSOR');
  }
}
export function mountPrivacy(
  api: Router,
  db: Database,
  auth: Auth,
  scope: Scope,
  sessionCheck: SessionCheck,
) {
  const key = () => loadKeyring();
  api.post('/privacy-requests', async (req, res) => {
    const body: unknown = req.body;
    input('/privacy-requests', 'post', body);
    ensure(isRecord(body) && typeof body.type === 'string', 400, 'INVALID_REQUEST');
    const a = await auth(req);
    const requestKey = req.get('Idempotency-Key');
    ensure(
      requestKey &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          requestKey,
        ),
      400,
      'INVALID_REQUEST',
    );
    const requestHash = createHash('sha256')
      .update(JSON.stringify(canonical(body)))
      .digest('hex');
    const groupId = body.groupId === undefined ? undefined : oid(body.groupId);
    const type = body.type;
    const details = typeof body.details === 'string' ? body.details.trim() : undefined;
    const result = await tx(async (s) => {
      const opt = { session: s };
      await sessionCheck(a, s);
      // Serialize with password reset, logout and concurrent privacy submissions.
      const user = await db
        .collection<UserRow>('users')
        .updateOne(
          { _id: a.userId, sessionEpoch: a.epoch, disabledAt: null, ...syntheticOnly() },
          { $inc: { authFence: 1 } },
          opt,
        );
      ensure(user.matchedCount === 1, 401, 'SESSION_REVOKED');
      const session = await db
        .collection<SessionRow>('sessions')
        .updateOne(
          { _id: a.sid, userId: a.userId, revokedAt: null, expiresAt: { $gt: new Date() } },
          { $set: { lastUsedAt: new Date() } },
          opt,
        );
      ensure(session.matchedCount === 1, 401, 'SESSION_REVOKED');
      const requests = db.collection<PrivacyRow>('privacy_requests');
      const existing = await requests.findOne({ userId: a.userId, requestKey }, opt);
      if (existing) {
        ensure(existing.requestHash === requestHash, 409, 'IDEMPOTENCY_KEY_REUSED');
        return dto('PrivacyRequest', existing);
      }
      if (groupId) await scope(a, groupId, s, true);
      // A request is intake only. No user-facing route executes erasure or withdrawal.
      const row: PrivacyRow = {
        _id: new mongoose.Types.ObjectId(),
        userId: a.userId,
        ...(groupId ? { groupId } : {}),
        ...(details ? { details } : {}),
        type,
        status: 'PENDING',
        requestedAt: new Date(),
        version: 1,
        requestKey,
        requestHash,
      };
      await requests.insertOne(row, opt);
      return dto('PrivacyRequest', row);
    });
    res.status(201).json(result);
  });
  api.get('/privacy-requests', async (req, res) => {
    const a = await auth(req);
    const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
    ensure(Number.isInteger(limit) && limit >= 1 && limit <= 100, 400, 'INVALID_REQUEST');
    const filter: Filter<PrivacyRow> = { userId: a.userId },
      { order } = listOrder(req.query.sort, dateOrders('requestedAt'), 'newest'),
      status = enumParam(req.query.status, privacyStatuses),
      type = enumParam(req.query.type, privacyTypes),
      query = queryFingerprint(req.query),
      past = order === -1 ? '$lt' : '$gt';
    if (status) filter.status = status;
    if (type) filter.type = type;
    if (req.query.cursor !== undefined) {
      const cursor = readPrivacyCursor(key(), idText(a.userId), query, req.query.cursor);
      filter.$or = [
        { requestedAt: { [past]: cursor.at } },
        { requestedAt: cursor.at, _id: { [past]: cursor.id } },
      ];
    }
    res.json(
      await tx(async (s) => {
        await sessionCheck(a, s);
        const rows = await db
          .collection<PrivacyRow>('privacy_requests')
          .find(filter, { session: s })
          .sort({ requestedAt: order, _id: order })
          .limit(limit + 1)
          .toArray();
        const page = rows.slice(0, limit);
        return output('PrivacyRequestPage', {
          items: page.map((row) => dto('PrivacyRequest', row)),
          nextCursor:
            rows.length > limit && page.length
              ? privacyCursor(key(), idText(a.userId), query, page[page.length - 1])
              : null,
        });
      }),
    );
  });
  api.get('/privacy-requests/:requestId', async (req, res) => {
    const a = await auth(req);
    const id = oid(req.params.requestId);
    res.json(
      await tx(async (s) => {
        await sessionCheck(a, s);
        const row = await db
          .collection<PrivacyRow>('privacy_requests')
          .findOne({ _id: id, userId: a.userId }, { session: s });
        ensure(row, 404, 'RESOURCE_NOT_FOUND');
        return dto('PrivacyRequest', row);
      }),
    );
  });
  // The export a reviewer opened on an own ACCESS/EXPORT request; 72-hour window, audited.
  api.get('/privacy-requests/:requestId/export', async (req, res) => {
    const a = await auth(req);
    const id = oid(req.params.requestId);
    const body = await tx(async (s) => {
      await sessionCheck(a, s);
      const row = await db
        .collection<PrivacyRow>('privacy_requests')
        .findOne({ _id: id, userId: a.userId }, { session: s });
      ensure(row, 404, 'RESOURCE_NOT_FOUND');
      const now = new Date(),
        state = exportState(row, now);
      ensure(state !== 'NOT_READY', 409, 'INVALID_TRANSITION');
      ensure(state === 'READY', 410, 'EXPORT_EXPIRED');
      const data = await buildExport(db, s, row, now);
      await db.collection('audit_logs').insertOne(
        {
          groupId: null,
          actorType: 'USER',
          actorId: a.userId,
          action: 'PRIVACY_EXPORT_DOWNLOADED',
          entityType: 'PRIVACY_REQUEST',
          entityId: row._id,
          requestId: req.requestId,
          metadata: { collections: Object.keys(data.records).length },
          occurredAt: now,
          createdAt: now,
        },
        { session: s },
      );
      return output('PrivacyExport', data);
    });
    res
      .set(
        'Content-Disposition',
        'attachment; filename="carecircle-export-' + idText(id) + '.json"',
      )
      .json(body);
  });
}
