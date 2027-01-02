import mongoose from 'mongoose';
import { syntheticOnly } from './app-env.mts';
import { randomUUID } from 'node:crypto';
import { connect, tx } from './db.mts';
import { qaGroupScope } from './qa-scope.mts';
import { generateSlots, slotRefillMs, type StoredRegimen } from './schedules.mts';
import { cleanupVault } from './vault-cleanup.mts';
import { idText } from './domain-types.mts';
import { publishOutbox } from './outbox.mts';
import { handoverAlerts, alertAudience, type HandoverAlertKind } from './handover-alerts.mts';
import { reminderDue, reminderRoles, reminderWindowMs } from './dose-reminders.mts';
import { createMailer, emailConfig } from './email.mts';
import { environmentPolicy } from './pilot-identifiers.mts';
import { deliverNotificationEmails } from './notification-email.mts';
import { errorFields, log } from './log.mts';
import { createPlaceSearch, serverKey } from './place-search.mts';
import { pinLookup, refreshGooglePins } from './place-pin-job.mts';
type Id = mongoose.Types.ObjectId;
type GroupRow = {
  _id: Id;
  synthetic: boolean;
  status: string;
  consentId: Id;
  membershipVersion: number;
  authFence: number;
};
type ConsentRow = { _id: Id; groupId: Id; withdrawnAt?: Date | null };
type DoseRow = {
  _id: Id;
  groupId: Id;
  version: number;
  doseType: string;
  status: string;
  medicationId: Id;
  scheduleVersion: number;
  activeSlot?: boolean;
  reminderState: string;
  scheduledAt: Date;
  updatedAt: Date;
};
type TaskRow = {
  _id: Id;
  groupId: Id;
  version: number;
  assignmentStatus: string;
  executionStatus: string;
  assigneeId: Id | null;
  assignmentVersion: number;
  scheduleVersion: number;
  scheduledAt: Date;
  updatedAt: Date;
  createdBy: Id;
  type?: string;
  assignedAt?: Date;
  reminderEligibleFrom?: Date;
};
type MembershipRow = { groupId: Id; userId: Id; role: string; removedAt?: Date | null };
type SystemAudit = {
  groupId: Id;
  actorType: 'SYSTEM';
  actorId: null;
  action: string;
  entityType: string;
  entityId: Id;
  requestId: string;
  metadata: Record<string, unknown>;
  occurredAt: Date;
  createdAt: Date;
};
type Outbox = {
  eventId: string;
  groupId: Id;
  aggregateType: string;
  aggregateId: Id;
  aggregateVersion: number;
  eventType: string;
  actorType: 'SYSTEM';
  correlationId: string;
  occurredAt: Date;
  audiencePolicy: 'SOURCE_AUTHORIZED';
  state: 'PENDING';
  attempts: number;
  nextAttemptAt: Date;
};
type DoseHistory = {
  groupId: Id;
  logId: Id;
  previousStatus: 'SCHEDULED';
  newStatus: 'MISSED';
  previousVersion: number;
  actorType: 'SYSTEM';
  recordedAt: Date;
  createdAt: Date;
};
type WorkerNotification = {
  userId: Id;
  dedupeKey: string;
  groupId: Id;
  type: 'DOSE_MISSED_ALERT' | 'DOSE_REMINDER' | HandoverAlertKind;
  sourceId: Id;
  priority: 'NORMAL' | 'HIGH';
  state: 'UNREAD';
  deliveryState: 'PENDING';
  version: number;
  createdAt: Date;
  updatedAt: Date;
  assignmentVersion?: number;
  scheduleVersion?: number;
};
type AlertReceipt = { jobKey: string; groupId: Id; taskId: Id; createdAt: Date };
type Collections = {
  care_groups: GroupRow;
  consent_records: ConsentRow;
  medications: StoredRegimen & { generationThrough?: Date };
  medication_logs: DoseRow;
  tasks: TaskRow;
  group_memberships: MembershipRow;
  audit_logs: SystemAudit;
  outbox_events: Outbox;
  dose_history: DoseHistory;
  notifications: WorkerNotification;
  handover_alert_receipts: AlertReceipt;
};
// Read before connecting so a misconfigured provider fails fast without touching Atlas.
const emailSettings = emailConfig();
const notificationMailer = emailSettings.enabled ? createMailer(emailSettings) : null;
const placeKey = serverKey();
const placeLookup = placeKey ? pinLookup(createPlaceSearch(placeKey)) : null;
const db = await connect(),
  c = <K extends keyof Collections>(n: K) => db.collection<Collections[K]>(n);
const group = process.env.QA_WORKER_GROUP;
const scope = await qaGroupScope(db, group ? new mongoose.Types.ObjectId(group) : undefined);
let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    stopping = true;
  });
async function systemEvent(
  s: mongoose.ClientSession,
  g: Id,
  type: string,
  aggregate: string,
  row: { _id: Id; version: number },
  metadata: Record<string, unknown> = {},
) {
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
async function withGroup(
  g: Id,
  fn: (
    session: mongoose.ClientSession,
    options: { session: mongoose.ClientSession },
  ) => Promise<void>,
) {
  await tx(async (s) => {
    const o = { session: s },
      group = await c('care_groups').findOne({ _id: g, ...syntheticOnly(), status: 'ACTIVE' }, o);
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
      ...scope,
      isActive: true,
      frequencyType: { $ne: 'PRN' },
      $or: [
        { generationThrough: { $exists: false } },
        { generationThrough: { $lt: new Date(+now + slotRefillMs) } },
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
      if (m && (!m.generationThrough || +m.generationThrough < +new Date() + slotRefillMs))
        await generateSlots(db, m, s);
    });
  }
  // A reminder is an inbox record, never an instruction to administer medication.
  for await (const candidate of c('medication_logs').find(
    {
      ...scope,
      doseType: 'SCHEDULED',
      status: 'SCHEDULED',
      activeSlot: true,
      reminderState: 'PENDING',
      scheduledAt: { $gt: new Date(+now - reminderWindowMs), $lte: now },
    },
    { projection: { _id: 1, groupId: 1 } },
  )) {
    if (stopping) break;
    await withGroup(candidate.groupId, async (s, o) => {
      const d = await c('medication_logs').findOne(
        { _id: candidate._id, groupId: candidate.groupId },
        o,
      );
      if (!d) return;
      const m = await c('medications').findOne({ _id: d.medicationId, groupId: d.groupId }, o);
      if (!reminderDue(d, m, new Date())) return;
      const next = await c('medication_logs').findOneAndUpdate(
        { _id: d._id, version: d.version, status: 'SCHEDULED', reminderState: 'PENDING' },
        { $set: { reminderState: 'SENT', updatedAt: new Date() }, $inc: { version: 1 } },
        { ...o, returnDocument: 'after' },
      );
      if (!next) return;
      const members = await c('group_memberships')
        .find({ groupId: d.groupId, removedAt: null, role: { $in: reminderRoles } }, o)
        .toArray();
      for (const member of members) {
        const time = new Date();
        await c('notifications').updateOne(
          {
            userId: member.userId,
            // With its time: a dose moved by an edit is reminded of again at the new time.
            dedupeKey: 'DOSE_REMINDER:' + idText(d._id) + ':' + d.scheduledAt.toISOString(),
          },
          {
            $setOnInsert: {
              groupId: d.groupId,
              sourceId: d._id,
              type: 'DOSE_REMINDER',
              priority: 'NORMAL',
              state: 'UNREAD',
              deliveryState: 'PENDING',
              version: 1,
              scheduleVersion: d.scheduleVersion,
              createdAt: time,
              updatedAt: time,
            },
          },
          { ...o, upsert: true },
        );
      }
      await systemEvent(s, d.groupId, 'DOSE_REMINDER', 'DOSE', next, {
        channel: 'IN_APP',
      });
    });
  }
  for await (const candidate of c('medication_logs').find(
    {
      ...scope,
      doseType: 'SCHEDULED',
      status: 'SCHEDULED',
      scheduledAt: { $lte: new Date(+now - 2700000) },
    },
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
          { userId: m.userId, dedupeKey: 'DOSE_MISSED_ALERT:' + idText(d._id) },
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
  // Re-read under the group fence: no stale assignment or removed member may receive an alert.
  for await (const candidate of c('tasks').find(
    {
      ...scope,
      executionStatus: { $in: ['NOT_STARTED', 'IN_PROGRESS'] },
      $or: [
        { scheduledAt: { $lte: new Date(+now + 24 * 3600000) } },
        {
          assignmentStatus: 'PENDING_ACCEPTANCE',
          assignedAt: { $lte: new Date(+now - 6 * 3600000) },
        },
      ],
    },
    { projection: { _id: 1, groupId: 1 } },
  )) {
    if (stopping) break;
    await withGroup(candidate.groupId, async (s, o) => {
      const task = await c('tasks').findOne({ _id: candidate._id, groupId: candidate.groupId }, o);
      if (!task) return;
      const alerts = handoverAlerts(task, new Date());
      if (!alerts.length) return;
      const members = await c('group_memberships')
        .find({ groupId: task.groupId, removedAt: null }, o)
        .toArray();
      for (const alert of alerts) {
        const receipt = await c('handover_alert_receipts').updateOne(
          { jobKey: alert.key },
          {
            $setOnInsert: {
              groupId: task.groupId,
              taskId: task._id,
              createdAt: new Date(),
            },
          },
          { ...o, upsert: true },
        );
        if (!receipt.upsertedCount) continue;
        for (const member of members) {
          if (!alertAudience(alert.type, task, member)) continue;
          const time = new Date();
          await c('notifications').updateOne(
            { userId: member.userId, dedupeKey: alert.key },
            {
              $setOnInsert: {
                groupId: task.groupId,
                type: alert.type,
                sourceId: task._id,
                priority: alert.priority,
                state: 'UNREAD',
                deliveryState: 'PENDING',
                version: 1,
                scheduleVersion: alert.scheduleVersion,
                ...(alert.assignmentVersion === undefined
                  ? {}
                  : { assignmentVersion: alert.assignmentVersion }),
                createdAt: time,
                updatedAt: time,
              },
            },
            { ...o, upsert: true },
          );
        }
        await systemEvent(s, task.groupId, alert.type, 'TASK', task, {
          scheduleVersion: alert.scheduleVersion,
          ...(alert.assignmentVersion === undefined
            ? {}
            : { assignmentVersion: alert.assignmentVersion }),
        });
      }
    });
  }
  for await (const candidate of c('tasks').find(
    {
      ...scope,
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
      if (!t || !t.assigneeId) return;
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
let publisher: Promise<void> | undefined;
function publishTick() {
  if (stopping || publisher) return;
  publisher = publishOutbox(db, 50, scope.groupId)
    .then(({ failed }) => {
      if (failed) log.warn('job', { job: 'outbox', outcome: 'deferred_or_failed', failed });
    })
    .catch(() => log.error('job', { job: 'outbox', outcome: 'unavailable' }))
    .finally(() => {
      publisher = undefined;
    });
}
const publishing = process.argv.includes('--watch') ? setInterval(publishTick, 2000) : undefined;
try {
  log.info('job', {
    job: 'reconcile',
    outcome: 'started',
    channel: notificationMailer ? 'digest_email' : 'no_email',
  });
  if (publishing) publishTick();
  do {
    try {
      await pass();
      if (notificationMailer && emailSettings.enabled) {
        // Counts only: no recipients, addresses or notification content are logged.
        const sent = await deliverNotificationEmails({
          db,
          mailer: notificationMailer,
          appOrigin: emailSettings.appOrigin,
          dailyLimit: emailSettings.dailyLimit,
          policy: environmentPolicy(),
          groupId: scope.groupId,
        });
        log.info('job', {
          job: 'notification_email',
          outcome: 'complete',
          sent: sent.sent,
          skipped: sent.skipped,
          deferred: sent.deferred,
          failed: sent.failed,
          expired: sent.expired,
        });
      }
      await cleanupVault(db);
      // Pins that came from Google: a fresh position before 30 days, or removal after.
      const pins = await refreshGooglePins(db, placeLookup, new Date(), scope.groupId);
      if (pins.refreshed || pins.removed || pins.deferred)
        log.info('job', { job: 'place_pins', outcome: 'complete', ...pins });
      if (!publishing) {
        const result = await publishOutbox(db, 50, scope.groupId);
        if (result.failed) process.exitCode = 1;
      }
      log.info('job', { job: 'reconcile', outcome: 'complete' });
    } catch (error) {
      // Class and place of the failure only: no record content is logged.
      log.error('job', { job: 'reconcile', outcome: 'failed', ...errorFields(error) });
      if (!process.argv.includes('--watch')) process.exitCode = 1;
    }
    if (!process.argv.includes('--watch') || stopping) break;
    await new Promise<void>((r) => setTimeout(r, 60000));
  } while (!stopping);
} finally {
  clearInterval(publishing);
  await publisher;
  await mongoose.disconnect();
}
