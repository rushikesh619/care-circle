// Per-account settings. Currently: email notification preferences (opt-in, default off).
import type { Router } from 'express';
import type { Auth, Id, SessionCheck } from './http-types.mts';
import { tx, type Database } from './db.mts';
import { ensure } from './rules.mts';
import { input, output } from './contracts.mts';
import { isRecord } from './domain-types.mts';
import { environmentPolicy } from './pilot-identifiers.mts';
import { emailReachable, emailScopes, readPreferences } from './notification-email.mts';

type AccountRow = {
  _id: Id;
  synthetic: boolean;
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
      // True only when this deployment sends email and the account's address can receive it.
      emailDeliverable: emailEnabled && emailReachable(u, environmentPolicy()),
    });
  }
  api.get(path, async (req, res) => {
    const a = await auth(req);
    res.json(
      await tx(async (s) => {
        await sessionCheck(a, s);
        const u = await users.findOne({ _id: a.userId, synthetic: true }, { session: s });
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
        emailScopes.some((v) => v === body.emailScope),
      400,
      'INVALID_REQUEST',
    );
    res.json(
      await tx(async (s) => {
        await sessionCheck(a, s);
        const u = await users.findOneAndUpdate(
          { _id: a.userId, synthetic: true, disabledAt: null },
          {
            $set: {
              notificationPreferences: {
                emailEnabled: body.emailEnabled,
                emailScope: body.emailScope,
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
}
