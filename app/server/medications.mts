import { DateTime } from 'luxon';
import mongoose from 'mongoose';
import type { Router } from 'express';
import type { Filter } from 'mongodb';
import type { Auth, Scope, Id, RequestContext } from './http-types.mts';
import { idText, isRecord, type DocumentAccess } from './domain-types.mts';
import { oid, type Database } from './db.mts';
import { ensure } from './rules.mts';
import { dateOrders, listOrder, textSearch } from './list-order.mts';
import { dto, output } from './contracts.mts';
import {
  careService,
  id,
  same,
  manager,
  clean,
  type GroupResource,
  type VersionedResource,
} from './care-service.mts';
import {
  doseChanges,
  generateSlots,
  plannedSlots,
  type OpenDose,
  type StoredRegimen,
  type Schedule,
} from './schedules.mts';
import { canReadDocument } from './vault-rules.mts';
import {
  MAX_SUMMARY_DOSES,
  MAX_SUMMARY_MEDICINES,
  summarize,
  summaryWindow,
  type SummaryDose,
  type SummaryMedicine,
} from './dose-summary-rules.mts';
type Body = Record<string, unknown>;
type MedicationRow = VersionedResource &
  StoredRegimen & {
    startAt: Date;
    endAt?: Date | null;
    createdAt: Date;
    source: string;
    linkedPrescriptionDocId?: Id | null;
  };
type DoseRow = VersionedResource & {
  doseType: string;
  status: string;
  createdAt: Date;
  actedAt?: Date;
  actedBy?: Id;
  claim?: { userId: Id; expiresAt: Date } | null;
};
type MedicationApply = (
  ctx: RequestContext,
  med: MedicationRow,
  body: Body,
) => Promise<VersionedResource>;
type DoseApply = (ctx: RequestContext, dose: DoseRow, body: Body) => Promise<VersionedResource>;
function body(value: unknown): Body {
  ensure(isRecord(value), 400, 'INVALID_REQUEST');
  return value;
}
function instant(value: unknown): Date {
  ensure(typeof value === 'string', 400, 'INVALID_REQUEST');
  const date = new Date(value);
  ensure(Number.isFinite(+date), 422, 'VALIDATION_FAILED');
  return date;
}
/** Whether a stored value and an entered one are the same; dates and ids compare by value. */
const sameValue = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
function optionalId(value: unknown): Id | undefined {
  return value instanceof mongoose.Types.ObjectId ? value : undefined;
}
function stringArray(value: unknown): string[] {
  ensure(Array.isArray(value), 422, 'VALIDATION_FAILED');
  const items: unknown[] = value;
  return items.map((item) => {
    ensure(typeof item === 'string', 422, 'VALIDATION_FAILED');
    return item;
  });
}
function frequency(
  b: Body,
):
  | Pick<Extract<Schedule, { frequencyType: 'FIXED_TIMES' }>, 'frequencyType' | 'fixedTimes'>
  | Pick<Extract<Schedule, { frequencyType: 'INTERVAL_HOURS' }>, 'frequencyType' | 'intervalHours'>
  | { frequencyType: 'PRN'; minIntervalHours: number } {
  if (b.frequencyType === 'FIXED_TIMES')
    return { frequencyType: 'FIXED_TIMES', fixedTimes: stringArray(b.fixedTimes).sort() };
  if (b.frequencyType === 'INTERVAL_HOURS') {
    ensure(typeof b.intervalHours === 'number', 422, 'VALIDATION_FAILED');
    return { frequencyType: 'INTERVAL_HOURS', intervalHours: b.intervalHours };
  }
  ensure(
    b.frequencyType === 'PRN' && typeof b.minIntervalHours === 'number',
    422,
    'VALIDATION_FAILED',
  );
  return { frequencyType: 'PRN', minIntervalHours: b.minIntervalHours };
}
function medicationRow(r: GroupResource | null): MedicationRow {
  ensure(
    r &&
      typeof r.version === 'number' &&
      typeof r.scheduleVersion === 'number' &&
      typeof r.name === 'string' &&
      typeof r.dosage === 'string' &&
      typeof r.instructions === 'string' &&
      typeof r.source === 'string' &&
      typeof r.timezone === 'string' &&
      typeof r.isActive === 'boolean' &&
      r.startAt instanceof Date &&
      r.createdAt instanceof Date,
    503,
    'DEPENDENCY_UNAVAILABLE',
  );
  return {
    ...r,
    ...frequency(r),
    version: r.version,
    scheduleVersion: r.scheduleVersion,
    name: r.name,
    dosage: r.dosage,
    instructions: r.instructions,
    source: r.source,
    timezone: r.timezone,
    isActive: r.isActive,
    startAt: r.startAt,
    endAt: r.endAt instanceof Date ? r.endAt : null,
    createdAt: r.createdAt,
    linkedPrescriptionDocId: optionalId(r.linkedPrescriptionDocId) ?? null,
  };
}
function doseRow(r: GroupResource | null): DoseRow {
  ensure(
    r &&
      typeof r.version === 'number' &&
      typeof r.doseType === 'string' &&
      typeof r.status === 'string' &&
      r.createdAt instanceof Date,
    503,
    'DEPENDENCY_UNAVAILABLE',
  );
  let claim: DoseRow['claim'] = null;
  if (r.claim) {
    ensure(
      isRecord(r.claim) &&
        r.claim.userId instanceof mongoose.Types.ObjectId &&
        r.claim.expiresAt instanceof Date,
      503,
      'DEPENDENCY_UNAVAILABLE',
    );
    claim = { userId: r.claim.userId, expiresAt: r.claim.expiresAt };
  }
  return {
    ...r,
    version: r.version,
    doseType: r.doseType,
    status: r.status,
    createdAt: r.createdAt,
    claim,
    actedAt: r.actedAt instanceof Date ? r.actedAt : undefined,
    actedBy: optionalId(r.actedBy),
  };
}
type SummaryDoseRow = {
  medicationId?: unknown;
  doseType?: unknown;
  status?: unknown;
  scheduledAt?: unknown;
  actedAt?: unknown;
  medicationName?: unknown;
  dosage?: unknown;
  instructions?: unknown;
};
function summaryDose(r: SummaryDoseRow): SummaryDose {
  const at = r.doseType === 'PRN' ? r.actedAt : r.scheduledAt;
  ensure(
    r.medicationId instanceof mongoose.Types.ObjectId &&
      typeof r.doseType === 'string' &&
      typeof r.status === 'string' &&
      at instanceof Date &&
      typeof r.medicationName === 'string' &&
      typeof r.dosage === 'string' &&
      typeof r.instructions === 'string',
    503,
    'DEPENDENCY_UNAVAILABLE',
  );
  return {
    medicationId: r.medicationId.toHexString(),
    doseType: r.doseType,
    status: r.status,
    at,
    medicationName: r.medicationName,
    dosage: r.dosage,
    instructions: r.instructions,
  };
}
type SummaryMedicineRow = {
  _id: Id;
  name?: unknown;
  dosage?: unknown;
  instructions?: unknown;
  isActive?: unknown;
};
function summaryMedicine(r: SummaryMedicineRow): SummaryMedicine {
  ensure(
    typeof r.name === 'string' &&
      typeof r.dosage === 'string' &&
      typeof r.instructions === 'string' &&
      typeof r.isActive === 'boolean',
    503,
    'DEPENDENCY_UNAVAILABLE',
  );
  return {
    id: r._id.toHexString(),
    name: r.name,
    dosage: r.dosage,
    instructions: r.instructions,
    isActive: r.isActive,
  };
}
export function mountMedications(api: Router, db: Database, auth: Auth, scope: Scope) {
  const { c, opt, event, timeline, change, route, read, page } = careService(api, db, auth, scope);
  const manage = (x: RequestContext) => ensure(manager(x.member), 403, 'INSUFFICIENT_GROUP_ROLE'),
    all = () => {};
  const changeMed = async (
    x: RequestContext,
    m: MedicationRow,
    patch: Body,
    unset: Record<string, '' | true | 1> = {},
  ) => medicationRow(await change(x, 'medications', m, patch, unset));
  const med = async (row: GroupResource, x: RequestContext) => {
      const r = medicationRow(row);
      const d = r.linkedPrescriptionDocId
        ? await c<DocumentAccess & { _id: Id; groupId: Id; category: string }>(
            'medical_documents',
          ).findOne({ _id: r.linkedPrescriptionDocId, groupId: x.g }, opt(x.s))
        : null;
      return dto('Medication', {
        ...r,
        linkedPrescriptionDocId: d && canReadDocument(x.member.role, x.a.userId, d) ? d._id : null,
      });
    },
    dose = (r: unknown) => dto('Dose', r);
  const common = {
    collection: 'medications',
    schema: 'Medication',
    project: med,
    authorize: manage,
  };
  const edit = (suffix: string, method: 'patch', operation: string, apply: MedicationApply) =>
    route({
      ...common,
      path: '/medications/:medId' + suffix,
      contract: '/medications/{medId}' + suffix,
      param: 'medId',
      method,
      operation,
      apply: (x, row, payload) => apply(x, medicationRow(row), body(payload)),
    });
  async function fields(x: RequestContext, b: Body, zone: string) {
    const ref = b.linkedPrescriptionDocId ? oid(b.linkedPrescriptionDocId) : null;
    if (ref) {
      const d = await c<DocumentAccess & { _id: Id; groupId: Id; category: string }>(
        'medical_documents',
      ).findOne({ _id: ref, groupId: x.g, category: 'PRESCRIPTION' }, opt(x.s));
      ensure(d && canReadDocument(x.member.role, x.a.userId, d), 422, 'INVALID_DOCUMENT_REFERENCE');
    }
    const startAt = instant(b.startAt),
      endAt = b.endAt ? instant(b.endAt) : null;
    ensure(
      Number.isFinite(+startAt) &&
        (!endAt || +endAt > +startAt) &&
        DateTime.now().setZone(zone).isValid,
      422,
      'VALIDATION_FAILED',
    );
    return {
      name: clean(b.name, 1, 200),
      dosage: clean(b.dosage, 1, 200),
      instructions: clean(b.instructions),
      source: clean(b.source, 1, 500),
      startAt,
      endAt,
      timezone: zone,
      linkedPrescriptionDocId: ref,
      ...frequency(b),
    };
  }
  async function revision(x: RequestContext, m: MedicationRow, reason: string) {
    await c('medication_revisions').insertOne(
      {
        groupId: x.g,
        medicationId: m._id,
        scheduleVersion: m.scheduleVersion,
        snapshot: dto('Medication', m),
        effectiveAt: new Date(),
        reason,
        actorId: x.a.userId,
      },
      opt(x.s),
    );
  }
  /** Brings the doses still SCHEDULED in line with an edited medicine; see doseChanges. */
  async function updateDoses(x: RequestContext, m: MedicationRow, now: Date) {
    const logs = c<OpenDose<Id> & { status: string; slotKey: string }>('medication_logs'),
      mine = { groupId: x.g, medicationId: m._id, doseType: 'SCHEDULED', activeSlot: true },
      open = await logs.find({ ...mine, status: 'SCHEDULED' }, opt(x.s)).toArray(),
      recorded = await logs
        .find({ ...mine, status: { $ne: 'SCHEDULED' }, scheduledAt: { $gte: now } }, opt(x.s))
        .toArray(),
      changes = doseChanges(open, m, now, new Set(recorded.map((d) => d.slotKey))),
      text = { medicationName: m.name, dosage: m.dosage, instructions: m.instructions };
    const update = (ids: Id[], patch: Body) =>
      c('medication_logs').updateMany(
        { groupId: x.g, _id: { $in: ids }, status: 'SCHEDULED' },
        { $set: { ...patch, updatedAt: now }, $inc: { version: 1 } },
        opt(x.s),
      );
    if (changes.cancel.length)
      await update(
        changes.cancel.map((d) => d._id),
        cancelled(now),
      );
    if (changes.retext.length)
      await update(
        changes.retext.map((d) => d._id),
        text,
      );
    for (const { dose: d, to } of changes.move)
      await update([d._id], {
        ...text,
        scheduledAt: to,
        slotKey: to.toISOString(),
        scheduleVersion: m.scheduleVersion,
        reminderState: 'PENDING',
        // Whoever said they would give it said so for the old time.
        claim: null,
      });
  }
  const cancelled = (now: Date) => ({
    status: 'CANCELLED',
    activeSlot: false,
    supersededAt: now,
    claim: null,
    reminderState: 'NOT_APPLICABLE',
  });
  async function supersede(x: RequestContext, m: MedicationRow) {
    const now = new Date();
    const future = {
      groupId: x.g,
      medicationId: m._id,
      doseType: 'SCHEDULED',
      status: 'SCHEDULED',
      scheduledAt: { $gte: now },
    };
    await c('medication_logs').updateMany(
      future,
      {
        $set: { ...cancelled(now), updatedAt: now },
        $inc: { version: 1 },
      },
      opt(x.s),
    );
    await c('job_execution_records').updateMany(
      { groupId: x.g, resourceId: m._id, status: { $in: ['PENDING', 'RUNNING', 'FAILED'] } },
      { $set: { status: 'SUPERSEDED', updatedAt: now } },
      opt(x.s),
    );
  }
  route({
    ...common,
    path: '/groups/:groupId/medications',
    contract: '/groups/{groupId}/medications',
    operation: 'CREATE_MEDICATION',
    status: 201,
    apply: async (x, _, payload) => {
      const b = body(payload);
      ensure(x.group, 503, 'DEPENDENCY_UNAVAILABLE');
      const now = new Date(),
        m = medicationRow({
          _id: id(),
          groupId: x.g,
          ...(await fields(x, b, x.group.timezone)),
          scheduleVersion: 1,
          version: 1,
          isActive: true,
          generationFence: 0,
          createdAt: now,
          updatedAt: now,
          createdBy: x.a.userId,
        });
      await c('medications').insertOne(m, opt(x.s));
      await revision(x, m, 'CREATED');
      await generateSlots(db, m, x.s, now);
      await timeline(x, 'MEDICATION_STARTED', 'MEDICATION', m, 'Regimen recorded');
      await event(x, 'MEDICATION_CREATED', 'MEDICATION', m);
      return m;
    },
  });
  edit('', 'patch', 'EDIT_MEDICATION', async (x, m, b) => {
    ensure(m.isActive, 409, 'INVALID_TRANSITION');
    ensure(x.group && m.timezone === x.group.timezone, 409, 'TIMEZONE_CHANGE_REQUIRES_REVIEW');
    const p = await fields(x, b, m.timezone),
      unset: Record<string, '' | true | 1> = {};
    for (const k of ['fixedTimes', 'intervalHours', 'minIntervalHours'])
      if (!(k in p)) unset[k] = '';
    // Saved without a change: no new revision, no timeline entry, and the doses are left alone.
    const before: Body = m;
    if (Object.entries(p).every(([k, v]) => sameValue(before[k], v))) return changeMed(x, m, {});
    const now = new Date(),
      n = await changeMed(x, m, { ...p, scheduleVersion: m.scheduleVersion + 1 }, unset);
    await revision(x, n, 'EDITED');
    await updateDoses(x, n, now);
    await generateSlots(db, n, x.s, now);
    await timeline(x, 'MEDICATION_UPDATED', 'MEDICATION', n, 'Regimen updated');
    await event(x, 'MEDICATION_UPDATED', 'MEDICATION', n);
    return n;
  });
  edit('/stop', 'patch', 'STOP_MEDICATION', async (x, m, b) => {
    ensure(m.isActive, 409, 'INVALID_TRANSITION');
    const reason = clean(b.reason, 1, 500);
    await supersede(x, m);
    const n = await changeMed(x, m, {
      isActive: false,
      stoppedAt: new Date(),
      stoppedBy: x.a.userId,
      stopReason: reason,
      scheduleVersion: m.scheduleVersion + 1,
    });
    await revision(x, n, reason);
    await timeline(x, 'MEDICATION_STOPPED', 'MEDICATION', n, 'Regimen stopped');
    await event(x, 'MEDICATION_STOPPED', 'MEDICATION', n);
    return n;
  });
  route({
    collection: 'medications',
    param: 'medId',
    schema: 'Dose',
    project: dose,
    authorize: all,
    path: '/medications/:medId/prn-logs',
    contract: '/medications/{medId}/prn-logs',
    operation: 'LOG_PRN',
    status: 201,
    apply: async (x, row, payload) => {
      const m = medicationRow(row),
        b = body(payload);
      const now = new Date(),
        at = instant(b.actedAt);
      ensure(
        m.isActive && m.frequencyType === 'PRN' && typeof m.minIntervalHours === 'number',
        409,
        'INVALID_TRANSITION',
      );
      ensure(
        +at >= +m.startAt &&
          +at >= +m.createdAt &&
          (!m.endAt || +at < +m.endAt) &&
          +at <= +now + 120000,
        422,
        'VALIDATION_FAILED',
      );
      const previous = await c<DoseRow>('medication_logs').findOne(
        { groupId: x.g, medicationId: m._id, doseType: 'PRN', status: 'TAKEN' },
        { ...opt(x.s), sort: { actedAt: -1 } },
      );
      if (previous) ensure(previous.actedAt, 503, 'DEPENDENCY_UNAVAILABLE');
      if (previous?.actedAt && +at - +previous.actedAt < m.minIntervalHours * 3600000)
        ensure(b.warningAcknowledged, 409, 'PRN_INTERVAL_WARNING');
      const log = {
        _id: id(),
        groupId: x.g,
        medicationId: m._id,
        version: 1,
        scheduleVersion: m.scheduleVersion,
        doseType: 'PRN',
        status: 'TAKEN',
        reminderState: 'NOT_APPLICABLE',
        medicationName: m.name,
        dosage: m.dosage,
        instructions: m.instructions,
        actedAt: at,
        actedBy: x.a.userId,
        recordedAt: now,
        createdAt: now,
        updatedAt: now,
      };
      await c('medications').updateOne(
        { _id: m._id, scheduleVersion: m.scheduleVersion },
        { $inc: { generationFence: 1 } },
        opt(x.s),
      );
      await c('medication_logs').insertOne(log, opt(x.s));
      await event(x, 'DOSE_STATUS_CHANGED', 'DOSE', log, {
        warningAcknowledged: b.warningAcknowledged,
      });
      return log;
    },
  });
  const logAction = (
    suffix: string,
    operation: string,
    hasBody: boolean,
    authorize: (ctx: RequestContext) => unknown,
    apply: DoseApply,
  ) =>
    route({
      collection: 'medication_logs',
      param: 'logId',
      schema: 'Dose',
      project: dose,
      path: '/medication-logs/:logId' + suffix,
      contract: '/medication-logs/{logId}' + suffix,
      operation,
      body: hasBody,
      authorize,
      apply: (x, row, payload) => apply(x, doseRow(row), hasBody ? body(payload) : {}),
    });
  const unresolved = (d: DoseRow) =>
    ensure(
      d.doseType === 'SCHEDULED' && ['SCHEDULED', 'MISSED'].includes(d.status),
      409,
      'DOSE_ALREADY_RESOLVED',
    );
  logAction('/claim', 'CLAIM_DOSE', false, all, async (x, d) => {
    unresolved(d);
    ensure(
      !d.claim || +d.claim.expiresAt <= Date.now() || same(d.claim.userId, x.a.userId),
      409,
      'DOSE_CLAIMED',
    );
    const n = await change(x, 'medication_logs', d, {
      claim: { userId: x.a.userId, expiresAt: new Date(Date.now() + 300000) },
    });
    await event(x, 'DOSE_CLAIM_CHANGED', 'DOSE', n);
    return n;
  });
  logAction('/release', 'RELEASE_DOSE', false, all, async (x, d) => {
    unresolved(d);
    ensure(d.claim && same(d.claim.userId, x.a.userId), 403, 'FORBIDDEN_RESOURCE_OWNER');
    const n = await change(x, 'medication_logs', d, { claim: null });
    await event(x, 'DOSE_CLAIM_CHANGED', 'DOSE', n);
    return n;
  });
  logAction('/correct', 'CORRECT_DOSE', true, manage, async (x, d, b) => {
    ensure(['TAKEN', 'SKIPPED'].includes(d.status), 409, 'INVALID_TRANSITION');
    const now = new Date(),
      at = instant(b.actedAt),
      reason = clean(b.reason, 1, 500);
    ensure(+at <= +now + 120000 && +at >= +d.createdAt, 422, 'VALIDATION_FAILED');
    const p: Body = {
        status: b.status,
        actedAt: at,
        actedBy: x.a.userId,
        recordedAt: now,
        claim: null,
      },
      unset: Record<string, '' | true | 1> = {};
    if (b.status === 'SKIPPED') p.skipReason = clean(b.skipReason, 1, 500);
    else unset.skipReason = '';
    if (b.lateReason) p.lateReason = clean(b.lateReason, 1, 500);
    await c('dose_history').insertOne(
      {
        groupId: x.g,
        logId: d._id,
        previousStatus: d.status,
        newStatus: b.status,
        previousVersion: d.version,
        previousActedAt: d.actedAt,
        previousActedBy: d.actedBy,
        actorId: x.a.userId,
        reason,
        actedAt: at,
        recordedAt: now,
        requestId: x.req.requestId,
        createdAt: now,
      },
      opt(x.s),
    );
    const n = await change(x, 'medication_logs', d, p, unset);
    await c('notifications').updateMany(
      { groupId: x.g, sourceId: d._id, type: 'DOSE_MISSED_ALERT', state: { $ne: 'RESOLVED' } },
      { $set: { state: 'RESOLVED', resolvedAt: now }, $inc: { version: 1 } },
      opt(x.s),
    );
    await event(x, 'DOSE_CORRECTED', 'DOSE', n, { corrected: true });
    return n;
  });
  read('/groups/:groupId/medications', async (req, a, s) => {
    const g = oid(req.params.groupId),
      { member } = await scope(a, g, s),
      filter: Filter<GroupResource> = {};
    if (req.query.isActive !== undefined) {
      ensure(
        typeof req.query.isActive === 'string' && ['true', 'false'].includes(req.query.isActive),
        400,
        'INVALID_REQUEST',
      );
      filter.isActive = req.query.isActive === 'true';
    }
    const name = textSearch(req.query.q);
    if (name) filter.name = name;
    const sort = listOrder(req.query.sort, dateOrders('createdAt'), 'newest');
    return page(
      req,
      { a, g, s, member, req },
      'medications',
      filter,
      sort.field,
      med,
      'MedicationPage',
      sort.order,
    );
  });
  read('/medications/:medId', async (req, a, s) => {
    const m = await c<MedicationRow>('medications').findOne({ _id: oid(req.params.medId) }, opt(s));
    ensure(m, 404, 'RESOURCE_NOT_FOUND');
    const { member } = await scope(a, m.groupId, s);
    return med(m, { a, g: m.groupId, s, member, req });
  });
  // Seven days of doses per medicine, for the Week view (UI/UX step 26). Every member may read
  // the doses of their circle, so the summary has no role rule of its own.
  read('/groups/:groupId/dose-summary', async (req, a, s) => {
    const g = oid(req.params.groupId),
      { group } = await scope(a, g, s),
      window = summaryWindow(req.query.end, group.timezone, new Date()),
      span = { $gte: window.from, $lt: window.to };
    const rows = await c<SummaryDoseRow & { _id: Id }>('medication_logs')
      .find(
        {
          groupId: g,
          $or: [
            { doseType: 'SCHEDULED', scheduledAt: span },
            { doseType: 'PRN', actedAt: span },
          ],
        },
        {
          ...opt(s),
          projection: {
            medicationId: 1,
            doseType: 1,
            status: 1,
            scheduledAt: 1,
            actedAt: 1,
            medicationName: 1,
            dosage: 1,
            instructions: 1,
          },
        },
      )
      .limit(MAX_SUMMARY_DOSES + 1)
      .toArray();
    const doses = rows.slice(0, MAX_SUMMARY_DOSES).map(summaryDose),
      named = [...new Set(doses.map((d) => d.medicationId))].map((x) => oid(x));
    // Medicines current at some point in the window, and any that has a dose in it.
    const medicines = await c<SummaryMedicineRow>('medications')
      .find(
        {
          groupId: g,
          $or: [
            { _id: { $in: named } },
            {
              startAt: { $lt: window.to },
              $and: [
                { $or: [{ stoppedAt: null }, { stoppedAt: { $gte: window.from } }] },
                { $or: [{ endAt: null }, { endAt: { $gte: window.from } }] },
              ],
            },
          ],
        },
        { ...opt(s), projection: { name: 1, dosage: 1, instructions: 1, isActive: 1 } },
      )
      .limit(MAX_SUMMARY_MEDICINES + named.length + 1)
      .toArray();
    return dto('DoseSummary', {
      groupId: g,
      timezone: group.timezone,
      ...summarize(
        window,
        group.timezone,
        doses,
        medicines.map(summaryMedicine),
        rows.length <= MAX_SUMMARY_DOSES,
      ),
    });
  });
  // Doses of a later day that are not created yet. Nothing is stored and nothing can be recorded.
  read('/groups/:groupId/planned-doses', async (req, a, s) => {
    const g = oid(req.params.groupId),
      { group } = await scope(a, g, s);
    ensure(
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date),
      400,
      'INVALID_REQUEST',
    );
    const day = DateTime.fromISO(req.query.date, { zone: group.timezone }).startOf('day');
    ensure(day.isValid, 400, 'INVALID_REQUEST');
    const filter: Filter<GroupResource> = {
      groupId: g,
      isActive: true,
      frequencyType: { $ne: 'PRN' },
    };
    if (req.query.medicationId) filter._id = oid(req.query.medicationId);
    const now = new Date(),
      rows = await c<GroupResource>('medications').find(filter, opt(s)).limit(500).toArray();
    const items = rows
      .map(medicationRow)
      .flatMap((m) =>
        plannedSlots(m, day.toJSDate(), day.plus({ days: 1 }).toJSDate(), now).map((at) => ({
          medicationId: idText(m._id),
          medicationName: m.name,
          dosage: m.dosage,
          instructions: m.instructions,
          scheduledAt: at.toISOString(),
        })),
      )
      .sort((x, y) => x.scheduledAt.localeCompare(y.scheduledAt));
    return output('PlannedDosePage', { items, nextCursor: null });
  });
  read('/groups/:groupId/medication-logs', async (req, a, s) => {
    const g = oid(req.params.groupId),
      { group, member } = await scope(a, g, s),
      filter: Filter<GroupResource> = {};
    if (req.query.medicationId) filter.medicationId = oid(req.query.medicationId);
    if (req.query.status) {
      ensure(
        typeof req.query.status === 'string' &&
          ['SCHEDULED', 'TAKEN', 'SKIPPED', 'MISSED', 'CANCELLED'].includes(req.query.status),
        400,
        'INVALID_REQUEST',
      );
      filter.status = req.query.status;
    }
    if (req.query.date) {
      ensure(
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date),
        400,
        'INVALID_REQUEST',
      );
      const day = DateTime.fromISO(req.query.date, { zone: group.timezone }).startOf('day');
      ensure(day.isValid, 400, 'INVALID_REQUEST');
      const span = { $gte: day.toJSDate(), $lt: day.plus({ days: 1 }).toJSDate() };
      filter.$or = [
        { doseType: 'SCHEDULED', scheduledAt: span },
        { doseType: 'PRN', actedAt: span },
      ];
    }
    const sort = listOrder(req.query.sort, dateOrders('createdAt'), 'newest');
    return page(
      req,
      { a, g, s, member, req },
      'medication_logs',
      filter,
      sort.field,
      dose,
      'DosePage',
      sort.order,
    );
  });
}
