import { DateTime } from 'luxon';
import { oid } from './db.mjs';
import { ensure } from './rules.mjs';
import { dto } from './contracts.mjs';
import { careService, id, same, manager, clean } from './care-service.mjs';
import { generateSlots } from './schedules.mjs';
import { canReadDocument } from './vault-rules.mjs';
export function mountMedications(api, db, auth, scope) {
  const { c, opt, event, timeline, change, route, read, page } = careService(api, db, auth, scope);
  const manage = (x) => ensure(manager(x.member), 403, 'INSUFFICIENT_GROUP_ROLE'),
    all = () => {};
  const med = async (r, x) => {
      const d = r.linkedPrescriptionDocId
        ? await c('medical_documents').findOne(
            { _id: r.linkedPrescriptionDocId, groupId: x.g },
            opt(x.s),
          )
        : null;
      return dto('Medication', {
        ...r,
        linkedPrescriptionDocId: d && canReadDocument(x.member.role, x.a.userId, d) ? d._id : null,
      });
    },
    dose = (r) => dto('Dose', r);
  const common = {
    collection: 'medications',
    schema: 'Medication',
    project: med,
    authorize: manage,
  };
  const edit = (suffix, method, operation, apply) =>
    route({
      ...common,
      path: '/medications/:medId' + suffix,
      contract: '/medications/{medId}' + suffix,
      param: 'medId',
      method,
      operation,
      apply,
    });
  async function fields(x, b, zone) {
    const ref = b.linkedPrescriptionDocId ? oid(b.linkedPrescriptionDocId) : null;
    if (ref) {
      const d = await c('medical_documents').findOne(
        { _id: ref, groupId: x.g, category: 'PRESCRIPTION' },
        opt(x.s),
      );
      ensure(d && canReadDocument(x.member.role, x.a.userId, d), 422, 'INVALID_DOCUMENT_REFERENCE');
    }
    const startAt = new Date(b.startAt),
      endAt = b.endAt ? new Date(b.endAt) : null;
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
      frequencyType: b.frequencyType,
      ...(b.frequencyType === 'FIXED_TIMES'
        ? { fixedTimes: [...b.fixedTimes].sort() }
        : b.frequencyType === 'INTERVAL_HOURS'
          ? { intervalHours: b.intervalHours }
          : { minIntervalHours: b.minIntervalHours }),
    };
  }
  async function revision(x, m, reason) {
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
  async function supersede(x, m) {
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
        $set: {
          status: 'CANCELLED',
          activeSlot: false,
          supersededAt: now,
          claim: null,
          reminderState: 'NOT_APPLICABLE',
          updatedAt: now,
        },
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
    apply: async (x, _, b) => {
      const now = new Date(),
        m = {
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
        };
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
    ensure(m.timezone === x.group.timezone, 409, 'TIMEZONE_CHANGE_REQUIRES_REVIEW');
    const p = await fields(x, b, m.timezone),
      unset = {};
    for (const k of ['fixedTimes', 'intervalHours', 'minIntervalHours'])
      if (!(k in p)) unset[k] = '';
    await supersede(x, m);
    const n = await change(
      x,
      'medications',
      m,
      { ...p, scheduleVersion: m.scheduleVersion + 1 },
      unset,
    );
    await revision(x, n, 'EDITED');
    await generateSlots(db, n, x.s);
    await timeline(x, 'MEDICATION_UPDATED', 'MEDICATION', n, 'Regimen updated');
    await event(x, 'MEDICATION_UPDATED', 'MEDICATION', n);
    return n;
  });
  edit('/stop', 'patch', 'STOP_MEDICATION', async (x, m, b) => {
    ensure(m.isActive, 409, 'INVALID_TRANSITION');
    const reason = clean(b.reason, 1, 500);
    await supersede(x, m);
    const n = await change(x, 'medications', m, {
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
    apply: async (x, m, b) => {
      const now = new Date(),
        at = new Date(b.actedAt);
      ensure(m.isActive && m.frequencyType === 'PRN', 409, 'INVALID_TRANSITION');
      ensure(
        +at >= +m.startAt &&
          +at >= +m.createdAt &&
          (!m.endAt || +at < +m.endAt) &&
          +at <= +now + 120000,
        422,
        'VALIDATION_FAILED',
      );
      const previous = await c('medication_logs').findOne(
        { groupId: x.g, medicationId: m._id, doseType: 'PRN', status: 'TAKEN' },
        { ...opt(x.s), sort: { actedAt: -1 } },
      );
      if (previous && +at - +previous.actedAt < m.minIntervalHours * 3600000)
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
  const logAction = (suffix, operation, body, authorize, apply) =>
    route({
      collection: 'medication_logs',
      param: 'logId',
      schema: 'Dose',
      project: dose,
      path: '/medication-logs/:logId' + suffix,
      contract: '/medication-logs/{logId}' + suffix,
      operation,
      body,
      authorize,
      apply,
    });
  const unresolved = (d) =>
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
      at = new Date(b.actedAt),
      reason = clean(b.reason, 1, 500);
    ensure(+at <= +now + 120000 && +at >= +d.createdAt, 422, 'VALIDATION_FAILED');
    const p = { status: b.status, actedAt: at, actedBy: x.a.userId, recordedAt: now, claim: null },
      unset = {};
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
      filter = {};
    if (req.query.isActive !== undefined) {
      ensure(['true', 'false'].includes(req.query.isActive), 400, 'INVALID_REQUEST');
      filter.isActive = req.query.isActive === 'true';
    }
    return page(
      req,
      { a, g, s, member, req },
      'medications',
      filter,
      'createdAt',
      med,
      'MedicationPage',
    );
  });
  read('/medications/:medId', async (req, a, s) => {
    const m = await c('medications').findOne({ _id: oid(req.params.medId) }, opt(s));
    ensure(m, 404, 'RESOURCE_NOT_FOUND');
    const { member } = await scope(a, m.groupId, s);
    return med(m, { a, g: m.groupId, s, member, req });
  });
  read('/groups/:groupId/medication-logs', async (req, a, s) => {
    const g = oid(req.params.groupId),
      { group, member } = await scope(a, g, s),
      filter = {};
    if (req.query.medicationId) filter.medicationId = oid(req.query.medicationId);
    if (req.query.status) {
      ensure(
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
    return page(
      req,
      { a, g, s, member, req },
      'medication_logs',
      filter,
      'createdAt',
      dose,
      'DosePage',
    );
  });
}
