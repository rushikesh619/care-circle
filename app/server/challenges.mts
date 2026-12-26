// Issues single-use, purpose-bound identity challenges and meters email sends.
// Shared by the HTTP auth routes (email delivery) and the local operator CLI.
import type { BinaryLike } from 'node:crypto';
import { syntheticOnly } from './app-env.mts';
import mongoose from 'mongoose';
import { tx, type Database } from './db.mts';
import { budgetDay } from './email.mts';
import { type ChallengePurpose, challengeHash, verificationCode } from './identity.mts';
import { CHALLENGE_TTL_MS, RESEND_COOLDOWN_MS } from './challenge-policy.mts';

const PURGE_AFTER_MS = 86400000;

type ChallengeUser = {
  _id: mongoose.Types.ObjectId;
  emailNormalized: string;
  synthetic: boolean;
  emailVerifiedAt?: Date | null;
  disabledAt?: Date | null;
  challengeFence?: number;
};
type BudgetCounter = { _id: string; count: number; expiresAt: Date };

/**
 * Replaces any open challenge of the same purpose and returns the new plaintext code, or null
 * when the account is not eligible (unknown, disabled, or wrong verification state) or an open
 * code of the same purpose was issued less than `cooldownMs` ago. Only the keyed hash is
 * stored; the code must be delivered and then discarded by the caller.
 */
export async function issueChallenge(
  db: Database,
  key: BinaryLike,
  email: string,
  purpose: ChallengePurpose,
  now = new Date(),
  cooldownMs = RESEND_COOLDOWN_MS,
): Promise<string | null> {
  const code = verificationCode();
  const issued = await tx(async (session) => {
    const user = await db.collection<ChallengeUser>('users').findOne(
      {
        emailNormalized: email,
        ...syntheticOnly(),
        disabledAt: null,
        emailVerifiedAt: purpose === 'SYNTHETIC_PASSWORD_RESET' ? { $type: 'date' } : null,
      },
      { session },
    );
    if (!user) return false;
    // Issue time is derived from the fixed TTL, so earlier challenge records need no new field.
    if (cooldownMs > 0) {
      const recent = await db.collection('identity_challenges').findOne(
        {
          userId: user._id,
          purpose,
          consumedAt: null,
          expiresAt: { $gt: new Date(+now + CHALLENGE_TTL_MS - cooldownMs) },
        },
        { session },
      );
      if (recent) return false;
    }
    await db
      .collection('users')
      .updateOne({ _id: user._id }, { $inc: { challengeFence: 1 } }, { session });
    await db
      .collection('identity_challenges')
      .updateMany(
        { userId: user._id, purpose, consumedAt: null },
        { $set: { consumedAt: now } },
        { session },
      );
    await db.collection('identity_challenges').insertOne(
      {
        userId: user._id,
        purpose,
        secretHash: challengeHash(purpose, key, email, code),
        expiresAt: new Date(+now + CHALLENGE_TTL_MS),
        purgeAfter: new Date(+now + PURGE_AFTER_MS),
        consumedAt: null,
      },
      { session },
    );
    return true;
  });
  return issued ? code : null;
}

/** Atomically reserves one send from the UTC-day budget; false once the limit is reached. */
export async function reserveEmailBudget(db: Database, limit: number, now = new Date()) {
  const day = budgetDay(now);
  const counter = await db
    .collection<BudgetCounter>('auth_attempts')
    .findOneAndUpdate(
      { _id: 'email-budget:' + day },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(Date.parse(day) + 2 * 86400000) } },
      { upsert: true, returnDocument: 'after' },
    );
  return !!counter && counter.count <= limit;
}
