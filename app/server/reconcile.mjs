import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import { connect, tx } from './db.mjs';
import { generateSlots } from './schedules.mjs';
import { cleanupVault } from './vault-cleanup.mjs';
const db = await connect(),
  c = (n) => db.collection(n);
let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM'])
  process.on(sig, () => {
    stopping = true;
  });
async function systemEvent(s, g, type, aggregate, row, metadata = {}) {
  const now = new Date(),
    requestId = randomUUID(),
    o = { session: s };
  await c('audit_logs').insertOne(
    {
      groupId: g,
      actorType: 'SYSTEM',
      actorId: null,
      action: type,
      entityType: aggregate,
      entityId: row._id,
      requestId,
      metadata,
      occurredAt: now,
      createdAt: now,
    },
    o,
  );
  await c('outbox_events').insertOne(
    {
      eventId: randomUUID(),
      groupId: g,
      aggregateType: aggregate,
      aggregateId: row._id,
      aggregateVersion: row.version,
      eventType: type,
      actorType: 'SYSTEM',
      correlationId: requestId,
      occurredAt: now,
      audiencePolicy: 'SOURCE_AUTHORIZED',
      state: 'PENDING',
      attempts: 0,
      nextAttemptAt: now,
    },
    o,
  );
}
async function withGroup(g, fn) {
  await tx(async (s) => {
    const o = { session: s },
      group = await c('care_groups').findOne({ _id: g, synthetic: true, status: 'ACTIVE' }, o);
    if (!group) return;
    if (
      !(await c('consent_records').findOne(
        { _id: group.consentId, groupId: g, withdrawnAt: null },
        o,
      ))
    )
      return;
    const fence = await c('care_groups').updateOne(
      { _id: g, membershipVersion: group.membershipVersion, status: 'ACTIVE' },
      { $inc: { authFence: 1 } },
      o,
    );
    if (!fence.matchedCount) return;
    await fn(s, o);
  });
}
async function pass() {
  const now = new Date();
  // Iterate due regimens rather than repeatedly scanning the first page. No backfill of uncreated past doses.
  for await (const candidate of c('medications').find(
    {
      isActive: true,
      frequencyType: { $ne: 'PRN' },
      $or: [
        { generationThrough: { $exists: false } },
        { generationThrough: { $lt: new Date(+now + 42 * 3600000) } },
      ],
    },
    { projection: { _id: 1, groupId: 1 } },
  )) {
    if (stopping) break;
    await withGroup(candidate.groupId, async (s, o) => {
      const m = await c('medications').findOne(
        {
          _id: candidate._id,
          groupId: candidate.groupId,
          isActive: true,
          frequencyType: { $ne: 'PRN' },
        },
        o,
      );
      if (m && (!m.generationThrough || +m.generationThrough < +new Date() + 42 * 3600000))
        await generateSlots(db, m, s);
    });
  }
  for await (const candidate of c('medication_logs').find(
    { doseType: 'SCHEDULED', status: 'SCHEDULED', scheduledAt: { $lte: new Date(+now - 2700000) } },
    { projection: { _id: 1, groupId: 1 } },
  )) {
    if (stopping) break;
    await withGroup(candidate.groupId, async (s, o) => {
      const d = await c('medication_logs').findOneAndUpdate(
        {
          _id: candidate._id,
          groupId: candidate.groupId,
          status: 'SCHEDULED',
          scheduledAt: { $lte: new Date(Date.now() - 2700000) },
        },
        { $set: { status: 'MISSED', updatedAt: new Date() }, $inc: { version: 1 } },
        { ...o, returnDocument: 'after' },
      );
      if (!d) return;
      await c('dose_history').insertOne(
        {
          groupId: d.groupId,
          logId: d._id,
          previousStatus: 'SCHEDULED',
          newStatus: 'MISSED',
          previousVersion: d.version - 1,
          actorType: 'SYSTEM',
          recordedAt: new Date(),
          createdAt: new Date(),
        },
        o,
      );
      const members = await c('group_memberships')
        .find(
          {
            groupId: d.groupId,
            removedAt: null,
            role: { $in: ['PRIMARY_ADMIN', 'FAMILY_MEMBER'] },
          },
          o,
        )
        .toArray();
      for (const m of members) {
        const time = new Date();
        await c('notifications').updateOne(
          { userId: m.userId, dedupeKey: 'DOSE_MISSED_ALERT:' + d._id },
          {
            $setOnInsert: {
              groupId: d.groupId,
              type: 'DOSE_MISSED_ALERT',
              sourceId: d._id,
              priority: 'HIGH',
              state: 'UNREAD',
              deliveryState: 'PENDING',
              version: 1,
              createdAt: time,
              updatedAt: time,
            },
          },
          { ...o, upsert: true },
        );
      }
      await systemEvent(s, d.groupId, 'DOSE_MISSED_ALERT', 'DOSE', d, {
        reasonCode: 'UNCONFIRMED_DEADLINE',
      });
    });
  }
  for await (const candidate of c('tasks').find(
    {
      assignmentStatus: 'ACCEPTED',
      executionStatus: 'NOT_STARTED',
      scheduledAt: { $lte: new Date(+now + 7200000) },
    },
    { projection: { _id: 1, groupId: 1 } },
  )) {
    if (stopping) break;
    await withGroup(candidate.groupId, async (s, o) => {
      const t = await c('tasks').findOne(
        {
          _id: candidate._id,
          groupId: candidate.groupId,
          assignmentStatus: 'ACCEPTED',
          executionStatus: 'NOT_STARTED',
          scheduledAt: { $lte: new Date(Date.now() + 7200000) },
        },
        o,
      );
      if (!t) return;
      if (
        !(await c('group_memberships').findOne(
          {
            groupId: t.groupId,
            userId: t.assigneeId,
            removedAt: null,
            role: { $in: ['PRIMARY_ADMIN', 'FAMILY_MEMBER', 'CAREGIVER'] },
          },
          o,
        ))
      )
        return;
      const n = await c('tasks').findOneAndUpdate(
        {
          _id: t._id,
          version: t.version,
          assignmentVersion: t.assignmentVersion,
          scheduleVersion: t.scheduleVersion,
        },
        { $set: { executionStatus: 'IN_PROGRESS', updatedAt: new Date() }, $inc: { version: 1 } },
        { ...o, returnDocument: 'after' },
      );
      if (n) await systemEvent(s, t.groupId, 'TASK_STARTED', 'TASK', n);
    });
  }
}
try {
  console.log(
    'CareCircle synthetic reconciliation process started. No external notifications are sent.',
  );
  do {
    try {
      await pass();
      await cleanupVault(db);
      console.log('Reconciliation pass complete.');
    } catch {
      console.error(
        'Reconciliation pass failed; inspect Atlas connectivity and configuration. No record content logged.',
      );
      if (!process.argv.includes('--watch')) process.exitCode = 1;
    }
    if (!process.argv.includes('--watch') || stopping) break;
    await new Promise((r) => setTimeout(r, 60000));
  } while (!stopping);
} finally {
  await mongoose.disconnect();
}
