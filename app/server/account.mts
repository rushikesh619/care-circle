// Per-account settings: notification preferences (email is opt-in and off by default; a care
// recipient may ask for every handover update) and display name.
import type { Router } from 'express';
import { syntheticOnly } from './app-env.mts';
import type { Auth, Id, SessionCheck } from './http-types.mts';
import { tx, type Database } from './db.mts';
import { ensure } from './rules.mts';
import { dto, input, output } from './contracts.mts';
import { isRecord } from './domain-types.mts';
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
};
const path = '/account/notification-preferences';

export function mountAccount(
  api: Router,
  db: Database,
  auth: Auth,
  sessionCheck: SessionCheck,
  emailEnabled: boolean,
) {
  const users = db.collection<AccountRow>('users');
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
        if (before.name !== name) {
          const now = new Date();
          await db.collection('audit_logs').insertOne(
            {
              groupId: null,
              actorType: 'USER',
              actorId: a.userId,
              action: 'ACCOUNT_RENAMED',
              entityType: 'USER',
              entityId: a.userId,
              requestId: req.requestId,
              metadata: {},
              occurredAt: now,
              createdAt: now,
            },
            { session: s },
          );
        }
        return dto('User', { ...u, mfaEnabled: !!u.mfaEnabled });
      }),
    );
  });
}
