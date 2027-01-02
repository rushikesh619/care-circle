import { randomUUID } from 'node:crypto';
import { syntheticOnly } from './app-env.mts';
import type { DocumentAccess, TaskAccess } from './domain-types.mts';
import { sameId } from './domain-types.mts';
import type { GroupRow, Id, MemberRow, Session } from './http-types.mts';
import { tx, type Database } from './db.mts';
import { qaGroupScope } from './qa-scope.mts';
import { maySignal, maxOutboxAttempts, retryDelay, type SignalSource } from './outbox-rules.mts';

type Event = {
  _id: Id;
  groupId?: Id;
  aggregateId: Id;
  aggregateType: string;
  eventType: string;
  audiencePolicy: string;
  state: string;
  attempts: number;
  nextAttemptAt: Date;
};
export type SyncSignal = {
  userId: Id;
  groupId: Id;
  revision: string;
  updatedAt: Date;
};

async function sourceFor(db: Database, event: Event, groupId: Id, session: Session) {
  const query = { _id: event.aggregateId, groupId },
    opt = { session };
  const exists = (name: string) => db.collection(name).findOne(query, opt);
  let source: SignalSource | null = null;
  switch (event.aggregateType) {
    case 'GROUP':
      if (sameId(event.aggregateId, groupId)) source = { kind: 'GROUP' };
      break;
    case 'MEMBERSHIP':
      if (await exists('group_memberships')) source = { kind: 'MEMBERSHIP' };
      break;
    case 'INVITE':
      if (await exists('group_invites')) source = { kind: 'INVITE' };
      break;
    case 'MEDICATION':
      if (await exists('medications')) source = { kind: 'MEDICATION' };
      break;
    case 'DOSE':
      if (await exists('medication_logs')) source = { kind: 'DOSE' };
      break;
    case 'TASK': {
      const task = await db
        .collection<TaskAccess & { createdBy?: Id }>('tasks')
        .findOne(query, opt);
      if (task) source = { kind: 'TASK', task };
      break;
    }
    case 'DOCUMENT': {
      const document = await db.collection<DocumentAccess>('medical_documents').findOne(query, opt);
      if (document) source = { kind: 'DOCUMENT', document };
      break;
    }
    case 'TIMELINE': {
      const entry = await db
        .collection<{ sourceType: string; referenceId: Id }>('timeline_entries')
        .findOne(query, opt);
      if (
        entry?.sourceType === 'EMERGENCY_NOTE' &&
        (await db.collection('emergency_notes').findOne({ _id: entry.referenceId, groupId }, opt))
      )
        source = { kind: 'EMERGENCY_NOTE' };
      break;
    }
  }
  return source;
}

// All effects are MongoDB writes in one transaction, not socket or push delivery.
// Competing publishers claim by updating the same pending row inside that transaction.
export async function publishOutbox(db: Database, limit = 50, groupId?: Id) {
  const scope = await qaGroupScope(db, groupId);
  const events = db.collection<Event>('outbox_events');
  const candidates = await events
    .find({ ...scope, state: 'PENDING', nextAttemptAt: { $lte: new Date() } })
    .sort({ nextAttemptAt: 1, _id: 1 })
    .limit(Math.max(1, Math.min(limit, 100)))
    .toArray();
  let published = 0,
    failed = 0;
  for (const candidate of candidates) {
    try {
      const done = await tx(async (session) => {
        const opt = { session };
        const claim = await events.findOneAndUpdate(
          { _id: candidate._id, state: 'PENDING', nextAttemptAt: { $lte: new Date() } },
          { $inc: { attempts: 1 } },
          { ...opt, returnDocument: 'after' },
        );
        if (!claim) return false;
        const g = claim.groupId;
        let recipientCount = 0;
        let outcome = 'NO_AUTHORIZED_RECIPIENTS';
        if (g && claim.audiencePolicy === 'SOURCE_AUTHORIZED') {
          const groups = db.collection<GroupRow>('care_groups');
          const group = await groups.findOne({ _id: g, ...syntheticOnly(), status: 'ACTIVE' }, opt);
          if (
            group &&
            (await db
              .collection('consent_records')
              .findOne({ _id: group.consentId, groupId: g, withdrawnAt: null }, opt))
          ) {
            // Serialize with membership, consent and source changes before materializing signals.
            const fence = await groups.updateOne(
              { _id: g, membershipVersion: group.membershipVersion, status: 'ACTIVE' },
              { $inc: { authFence: 1 } },
              opt,
            );
            if (fence.matchedCount !== 1) throw new Error('Group changed');
            const source = await sourceFor(db, claim, g, session);
            if (source) {
              const members = await db
                .collection<MemberRow>('group_memberships')
                .find({ groupId: g, removedAt: null }, opt)
                .limit(101)
                .toArray();
              if (members.length > 100) throw new Error('Group capacity exceeded');
              const revision = randomUUID();
              for (const member of members) {
                if (!maySignal(member, source, claim.eventType)) continue;
                await db
                  .collection<SyncSignal>('sync_signals')
                  .updateOne(
                    { userId: member.userId, groupId: g },
                    { $set: { revision, updatedAt: new Date() } },
                    { ...opt, upsert: true },
                  );
                recipientCount++;
              }
              if (recipientCount) outcome = 'SIGNALS_MATERIALIZED';
            } else outcome = 'SOURCE_UNAVAILABLE_OR_UNSUPPORTED';
          }
        }
        await events.updateOne(
          { _id: claim._id, state: 'PENDING' },
          {
            $set: {
              state: 'PUBLISHED',
              publishedAt: new Date(),
              publishOutcome: outcome,
              recipientCount,
            },
          },
          opt,
        );
        return true;
      });
      if (done) published++;
    } catch {
      // If commit succeeded despite an uncertain response, this conditional update is a no-op.
      const attempt = candidate.attempts + 1;
      const result = await events.updateOne(
        { _id: candidate._id, state: 'PENDING', attempts: candidate.attempts },
        {
          $inc: { attempts: 1 },
          $set: {
            state: attempt >= maxOutboxAttempts ? 'FAILED' : 'PENDING',
            nextAttemptAt: new Date(Date.now() + retryDelay(attempt)),
          },
        },
      );
      failed += result.modifiedCount;
    }
  }
  return { published, failed };
}
