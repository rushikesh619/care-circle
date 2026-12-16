import { isRecord } from './domain-types.mts';
import { isDeepStrictEqual } from 'node:util';
import mongoose from 'mongoose';
import { ensure } from './rules.mts';
import { databaseConfig } from './config.mts';
import { auditedDatabase } from './data-store.mts';
export const oid = (x: unknown) => {
  ensure(typeof x === 'string' && /^[a-f0-9]{24}$/i.test(x), 400, 'INVALID_ID');
  return new mongoose.Types.ObjectId(x);
};
export type Database = NonNullable<typeof mongoose.connection.db>;
type IndexDefinition = [
  string,
  Record<string, 1 | -1>,
  {
    unique?: boolean;
    partialFilterExpression?: Record<string, unknown>;
    expireAfterSeconds?: number;
  },
];
const indexes: IndexDefinition[] = [
  [
    'users',
    { emailNormalized: 1 },
    { unique: true, partialFilterExpression: { emailNormalized: { $type: 'string' } } },
  ],
  ['sessions', { userId: 1, revokedAt: 1 }, {}],
  ['refresh_tokens', { tokenHash: 1 }, { unique: true }],
  ['refresh_tokens', { familyId: 1 }, {}],
  ['refresh_tokens', { purgeAfter: 1 }, { expireAfterSeconds: 0 }],
  ['identity_challenges', { userId: 1, purpose: 1 }, {}],
  ['identity_challenges', { purgeAfter: 1 }, { expireAfterSeconds: 0 }],
  ['auth_attempts', { expiresAt: 1 }, { expireAfterSeconds: 0 }],
  ['mfa_enrollments', { userId: 1 }, { unique: true }],
  ['mfa_enrollments', { expiresAt: 1 }, { expireAfterSeconds: 0 }],
  ['group_memberships', { groupId: 1, userId: 1 }, { unique: true }],
  [
    'group_memberships',
    { groupId: 1 },
    { unique: true, partialFilterExpression: { role: 'CARE_RECIPIENT', removedAt: null } },
  ],
  ['group_invites', { tokenHash: 1 }, { unique: true }],
  ['group_invites', { groupId: 1, status: 1, expiresAt: 1 }, {}],
  ['group_invites', { purgeAfter: 1 }, { expireAfterSeconds: 0 }],
  ['invite_redemptions', { inviteId: 1, userId: 1 }, { unique: true }],
  ['invite_redemptions', { groupId: 1, status: 1 }, {}],
  [
    'privacy_requests',
    { userId: 1, requestKey: 1 },
    { unique: true, partialFilterExpression: { requestKey: { $type: 'string' } } },
  ],
  ['privacy_requests', { userId: 1, requestedAt: -1, _id: -1 }, {}],
  ['notifications', { userId: 1, dedupeKey: 1 }, { unique: true }],
  ['handover_alert_receipts', { jobKey: 1 }, { unique: true }],
  ['tasks', { executionStatus: 1, scheduledAt: 1 }, {}],
  ['tasks', { assignmentStatus: 1, assignedAt: 1 }, {}],
  ['notifications', { userId: 1, createdAt: -1, _id: -1 }, {}],
  ['task_assignment_history', { groupId: 1, taskId: 1, assignmentVersion: 1 }, {}],
  ['group_memberships', { userId: 1, removedAt: 1, groupId: 1 }, {}],
  ['tasks', { groupId: 1, assigneeId: 1, scheduledAt: 1 }, {}],
  ['tasks', { groupId: 1, scheduledAt: -1, _id: -1 }, {}],
  ['task_outcome_revisions', { taskId: 1, revision: 1 }, { unique: true }],
  ['task_notes', { groupId: 1, taskId: 1, occurredAt: -1, _id: -1 }, {}],
  ['timeline_entries', { groupId: 1, occurredAt: -1, _id: -1 }, {}],
  ['audit_logs', { groupId: 1, occurredAt: -1, _id: -1 }, {}],
  ['medications', { isActive: 1, generationThrough: 1 }, {}],
  ['medication_logs', { status: 1, scheduledAt: 1 }, {}],
  ['medication_logs', { status: 1, reminderState: 1, scheduledAt: 1 }, {}],
  ['tasks', { assignmentStatus: 1, executionStatus: 1, scheduledAt: 1 }, {}],
  ['medications', { groupId: 1, isActive: 1 }, {}],
  ['medications', { groupId: 1, createdAt: -1, _id: -1 }, {}],
  ['medication_revisions', { medicationId: 1, scheduleVersion: 1 }, { unique: true }],
  ['medication_logs', { groupId: 1, createdAt: -1, _id: -1 }, {}],
  ['medication_logs', { groupId: 1, scheduledAt: 1 }, {}],
  [
    'medication_logs',
    { medicationId: 1, slotKey: 1 },
    { unique: true, partialFilterExpression: { doseType: 'SCHEDULED', activeSlot: true } },
  ],
  ['idempotency_records', { userId: 1, groupId: 1, operation: 1, key: 1 }, { unique: true }],
  ['idempotency_records', { expiresAt: 1 }, { expireAfterSeconds: 0 }],
  [
    'medical_documents',
    { uploadId: 1 },
    { unique: true, partialFilterExpression: { uploadId: { $type: 'objectId' } } },
  ],
  ['upload_sessions', { stagingKey: 1 }, { unique: true }],
  ['medical_documents', { groupId: 1, isArchived: 1, createdAt: -1, _id: -1 }, {}],
  ['upload_sessions', { groupId: 1, uploadedBy: 1, state: 1, expiresAt: 1 }, {}],
  ['upload_sessions', { expiresAt: 1, cleanupAt: 1 }, {}],
  ['upload_sessions', { purgeAfter: 1 }, { expireAfterSeconds: 0 }],
  ['medical_documents', { isArchived: 1, purgeAfter: 1 }, {}],
  ['outbox_events', { eventId: 1 }, { unique: true }],
  ['outbox_events', { state: 1, nextAttemptAt: 1 }, {}],
  ['sync_signals', { userId: 1, groupId: 1 }, { unique: true }],
  ['task_notes', { groupId: 1, taskId: 1, createdAt: 1 }, {}],
  ['dose_history', { groupId: 1, logId: 1, recordedAt: 1 }, {}],
];

export async function ensureDatabaseIndexes(db: Database, createMissing = true) {
  const present = new Set(
    (await db.listCollections({}, { nameOnly: true }).toArray()).map((entry) => entry.name),
  );
  for (const name of new Set(indexes.map(([collection]) => collection))) {
    const collection = db.collection(name);
    const existing = present.has(name) ? await collection.indexes() : [];
    for (const [, keys, options] of indexes.filter(([candidate]) => candidate === name)) {
      const matching = existing.filter(
        (index) => JSON.stringify(index.key) === JSON.stringify(keys),
      );
      const correct = matching.some(
        (index) =>
          Boolean(index.unique) === Boolean(options.unique) &&
          index.expireAfterSeconds === options.expireAfterSeconds &&
          isDeepStrictEqual(index.partialFilterExpression, options.partialFilterExpression) &&
          !index.sparse &&
          !index.hidden,
      );
      if (correct) continue;
      if (matching.length || !createMissing)
        throw new Error('Missing or incompatible required index on ' + name);
      await collection.createIndex(keys, options);
    }
  }
}

export async function connect(): Promise<Database> {
  const config = databaseConfig();
  let db: Database;
  console.log('Startup: connecting to Atlas.');
  try {
    await mongoose.connect(config.uri, config.options);
    const connected = mongoose.connection.db;
    if (!connected) throw new Error('No database connection');
    db = connected;
    const hello: unknown = await db.admin().command({ hello: 1 });
    if (
      !isRecord(hello) ||
      !hello.setName ||
      !hello.logicalSessionTimeoutMinutes ||
      !hello.isWritablePrimary
    )
      throw new Error('Replica set with transactions required');
  } catch {
    await mongoose.disconnect().catch(() => {});
    throw new Error(
      'Atlas connection failed. Check the cluster, database user, IP access list, TLS and replica-set availability. Credentials are not logged.',
    );
  }
  console.log('Startup: Atlas connected; ensuring indexes.');
  try {
    await ensureDatabaseIndexes(db);
    console.log('Startup: indexes ready.');
  } catch {
    await mongoose.disconnect().catch(() => {});
    throw new Error(
      'Atlas index initialization failed. Check database permissions and existing index definitions.',
    );
  }
  // Every application query goes through the audited, soft-delete aware data layer.
  return auditedDatabase(db);
}
export async function tx<T>(fn: (session: mongoose.ClientSession) => Promise<T>): Promise<T> {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => fn(session), {
      readConcern: { level: 'snapshot' },
      writeConcern: { w: 'majority' },
      readPreference: 'primary',
      maxCommitTimeMS: 5000,
    });
  } finally {
    await session.endSession();
  }
}
