// Per-account settings: notification preferences (email is opt-in and off by default; a care
// recipient may ask for every handover update), display name and profile picture.
import type { Router } from 'express';
import mongoose from 'mongoose';
import { syntheticOnly } from './app-env.mts';
import type { Auth, Id, Session, SessionCheck } from './http-types.mts';
import { oid, tx, type Database } from './db.mts';
import { ensure } from './rules.mts';
import { dto, input, output } from './contracts.mts';
import { idText, isRecord } from './domain-types.mts';
import { pictureVisible, readPicture } from './picture-rules.mts';
import { environmentPolicy } from './pilot-identifiers.mts';
import { emailReachable, emailScopes, readPreferences } from './notification-email.mts';
import { wantsAllUpdates } from './notification-recipients.mts';

type AccountRow = {
  _id: Id;
  synthetic: boolean;
  name?: string;
  timezone?: string;
  mfaEnabled?: boolean;
  version?: number;
  emailNormalized?: string;
  emailVerifiedAt?: Date | null;
  disabledAt?: Date | null;
  notificationPreferences?: unknown;
  /** Set while the account has a profile picture; the picture's bytes are in profile_pictures. */
  pictureVersion?: number;
  /** The last version ever given out, kept when a picture is removed so versions never repeat. */
  pictureSeq?: number;
};
/** One row per account that has, or had, a picture; `data` is absent once it is removed. */
type PictureRow = { _id: Id; data?: unknown; side?: number; version?: number };
type MembershipRow = { _id: Id; userId: Id; groupId: Id; role: string; removedAt?: Date | null };
type RequestRow = { _id: Id; userId: Id; groupId: Id; status: string };
/** The stored bytes, however the driver hands them back. */
function pictureBytes(value: unknown): Buffer | null {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof mongoose.mongo.Binary) return Buffer.from(value.buffer);
  return null;
}
const path = '/account/notification-preferences';

export function mountAccount(
  api: Router,
  db: Database,
  auth: Auth,
  sessionCheck: SessionCheck,
  emailEnabled: boolean,
) {
  const users = db.collection<AccountRow>('users'),
    pictures = db.collection<PictureRow>('profile_pictures');
  const account = (u: AccountRow) => dto('User', { ...u, mfaEnabled: !!u.mfaEnabled });
  async function audit(req: { requestId?: string }, user: Id, action: string, s: Session) {
    const now = new Date();
    await db.collection('audit_logs').insertOne(
      {
        groupId: null,
        actorType: 'USER',
        actorId: user,
        action,
        entityType: 'USER',
        entityId: user,
        requestId: req.requestId,
        metadata: {},
        occurredAt: now,
        createdAt: now,
      },
      { session: s },
    );
  }
  function view(u: AccountRow) {
    return output('NotificationPreferences', {
      ...readPreferences(u.notificationPreferences),
      // Only matters in circles where the account is the care recipient.
      allUpdates: wantsAllUpdates(u.notificationPreferences),
      // True only when this deployment sends email and the account's address can receive it.
      emailDeliverable: emailEnabled && emailReachable(u, environmentPolicy()),
    });
  }
  api.get(path, async (req, res) => {
    const a = await auth(req);
    res.json(
      await tx(async (s) => {
        await sessionCheck(a, s);
        const u = await users.findOne({ _id: a.userId, ...syntheticOnly() }, { session: s });
        ensure(u && !u.disabledAt, 401, 'INVALID_TOKEN');
        return view(u);
      }),
    );
  });
  api.put(path, async (req, res) => {
    input(path, 'put', req.body);
    const a = await auth(req);
    const body: unknown = req.body;
    ensure(
      isRecord(body) &&
        typeof body.emailEnabled === 'boolean' &&
        emailScopes.some((v) => v === body.emailScope) &&
        (body.allUpdates === undefined || typeof body.allUpdates === 'boolean'),
      400,
      'INVALID_REQUEST',
    );
    res.json(
      await tx(async (s) => {
        await sessionCheck(a, s);
        const filter = { _id: a.userId, ...syntheticOnly(), disabledAt: null },
          before = await users.findOne(filter, { session: s });
        ensure(before, 401, 'INVALID_TOKEN');
        // A request that leaves allUpdates out keeps the stored choice.
        const allUpdates =
          typeof body.allUpdates === 'boolean'
            ? body.allUpdates
            : wantsAllUpdates(before.notificationPreferences);
        const u = await users.findOneAndUpdate(
          filter,
          {
            $set: {
              notificationPreferences: {
                emailEnabled: body.emailEnabled,
                emailScope: body.emailScope,
                allUpdates,
                updatedAt: new Date(),
              },
            },
          },
          { session: s, returnDocument: 'after' },
        );
        ensure(u, 401, 'INVALID_TOKEN');
        return view(u);
      }),
    );
  });
  // Display name shown to the account's care circles; rosters read it live.
  api.patch('/account/profile', async (req, res) => {
    input('/account/profile', 'patch', req.body);
    const a = await auth(req);
    const body: unknown = req.body;
    ensure(isRecord(body) && typeof body.name === 'string', 400, 'INVALID_REQUEST');
    const name = body.name.trim();
    ensure(name.length >= 1 && name.length <= 200, 422, 'VALIDATION_FAILED');
    res.json(
      await tx(async (s) => {
        await sessionCheck(a, s);
        const before = await users.findOne(
          { _id: a.userId, ...syntheticOnly(), disabledAt: null },
          { session: s },
        );
        ensure(before, 401, 'INVALID_TOKEN');
        const u = await users.findOneAndUpdate(
          { _id: a.userId, ...syntheticOnly(), disabledAt: null },
          { $set: { name, updatedAt: new Date() }, $inc: { version: 1 } },
          { session: s, returnDocument: 'after' },
        );
        ensure(u, 401, 'INVALID_TOKEN');
        if (before.name !== name) await audit(req, a.userId, 'ACCOUNT_RENAMED', s);
        return account(u);
      }),
    );
  });
  // Profile picture (owner decisions, 31 December 2026). The browser sends a small square JPEG
  // it has already cropped; picture-rules.mts checks it and removes its metadata. The bytes
  // live in their own collection so that no other read of the account carries them.
  api.put('/account/picture', async (req, res) => {
    input('/account/picture', 'put', req.body);
    const a = await auth(req);
    const body: unknown = req.body;
    ensure(isRecord(body), 400, 'INVALID_REQUEST');
    const picture = readPicture(body.image);
    ensure(picture.ok || picture.problem !== 'TOO_LARGE', 413, 'FILE_TOO_LARGE');
    ensure(picture.ok, 422, 'VALIDATION_FAILED');
    res.json(
      await tx(async (s) => {
        await sessionCheck(a, s);
        const mine = { _id: a.userId, ...syntheticOnly(), disabledAt: null };
        const before = await users.findOne(mine, { session: s });
        ensure(before, 401, 'INVALID_TOKEN');
        const version = Math.max(before.pictureSeq ?? 0, before.pictureVersion ?? 0) + 1;
        await pictures.updateOne(
          { _id: a.userId },
          { $set: { data: picture.data, side: picture.side, version } },
          { session: s, upsert: true },
        );
        const u = await users.findOneAndUpdate(
          mine,
          {
            $set: { pictureVersion: version, pictureSeq: version, updatedAt: new Date() },
            $inc: { version: 1 },
          },
          { session: s, returnDocument: 'after' },
        );
        ensure(u, 401, 'INVALID_TOKEN');
        await audit(req, a.userId, 'ACCOUNT_PICTURE_SET', s);
        return account(u);
      }),
    );
  });
  // Removing the picture removes its bytes; the initials are shown again.
  api.delete('/account/picture', async (req, res) => {
    const a = await auth(req);
    res.json(
      await tx(async (s) => {
        await sessionCheck(a, s);
        const mine = { _id: a.userId, ...syntheticOnly(), disabledAt: null };
        const before = await users.findOne(mine, { session: s });
        ensure(before, 401, 'INVALID_TOKEN');
        if (before.pictureVersion === undefined) return account(before);
        await pictures.updateOne(
          { _id: a.userId },
          { $unset: { data: '', side: '', version: '' } },
          { session: s },
        );
        const u = await users.findOneAndUpdate(
          mine,
          { $unset: { pictureVersion: '' }, $set: { updatedAt: new Date() }, $inc: { version: 1 } },
          { session: s, returnDocument: 'after' },
        );
        ensure(u, 401, 'INVALID_TOKEN');
        await audit(req, a.userId, 'ACCOUNT_PICTURE_REMOVED', s);
        return account(u);
      }),
    );
  });
  // A person's picture, for those who may see it (pictureVisible). Someone without a picture
  // and someone the caller may not see answer alike, so the answer tells nothing about either.
  api.get('/users/:userId/picture', async (req, res) => {
    const a = await auth(req),
      owner = oid(req.params.userId);
    res.json(
      await tx(async (s) => {
        await sessionCheck(a, s);
        const o = { session: s };
        const user = await users.findOne(
          { _id: owner, ...syntheticOnly(), disabledAt: null },
          { ...o, projection: { pictureVersion: 1 } },
        );
        ensure(user && user.pictureVersion !== undefined, 404, 'RESOURCE_NOT_FOUND');
        if (idText(owner) !== idText(a.userId)) {
          const memberships = await db
            .collection<MembershipRow>('group_memberships')
            .find({ userId: a.userId, removedAt: null }, o)
            .limit(101)
            .toArray();
          ensure(memberships.length <= 100, 503, 'DEPENDENCY_UNAVAILABLE');
          const circles = memberships.map((m) => m.groupId),
            shared = await db
              .collection<MembershipRow>('group_memberships')
              .find({ userId: owner, removedAt: null, groupId: { $in: circles } }, o)
              .limit(101)
              .toArray(),
            waiting = await db
              .collection<RequestRow>('invite_redemptions')
              .find(
                {
                  userId: owner,
                  status: 'PENDING_APPROVAL',
                  groupId: {
                    $in: memberships
                      .filter((m) => m.role === 'PRIMARY_ADMIN')
                      .map((m) => m.groupId),
                  },
                },
                o,
              )
              .limit(101)
              .toArray();
          ensure(
            pictureVisible({
              viewer: idText(a.userId),
              owner: idText(owner),
              memberships: memberships.map((m) => ({ groupId: idText(m.groupId), role: m.role })),
              ownerCircles: new Set(shared.map((m) => idText(m.groupId))),
              ownerRequests: new Set(waiting.map((r) => idText(r.groupId))),
            }),
            404,
            'RESOURCE_NOT_FOUND',
          );
        }
        const row = await pictures.findOne({ _id: owner }, o),
          bytes = row && row.version === user.pictureVersion ? pictureBytes(row.data) : null;
        ensure(bytes, 404, 'RESOURCE_NOT_FOUND');
        return output('ProfilePicture', {
          userId: idText(owner),
          version: user.pictureVersion,
          image: bytes.toString('base64'),
        });
      }),
    );
  });
}
