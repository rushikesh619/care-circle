export class Fault extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}
export const ensure = (ok, status, code) => {
  if (!ok) throw new Fault(status, code);
};
export const roles = ['PRIMARY_ADMIN', 'FAMILY_MEMBER', 'CARE_RECIPIENT', 'CAREGIVER'];
export const taskReadable = (role, user, task) =>
  roles.includes(role) && (role !== 'CAREGIVER' || String(task.assigneeId) === String(user));
export const taskWritable = (role, user, task) =>
  ['PRIMARY_ADMIN', 'FAMILY_MEMBER', 'CAREGIVER'].includes(role) &&
  String(task.assigneeId) === String(user) &&
  task.assignmentStatus === 'ACCEPTED' &&
  !['COMPLETED', 'CANCELLED'].includes(task.executionStatus);
export function dosePatch(dose, body, user, now = new Date()) {
  ensure(
    dose.doseType === 'SCHEDULED' && ['SCHEDULED', 'MISSED'].includes(dose.status),
    409,
    'DOSE_ALREADY_RESOLVED',
  );
  ensure(['TAKEN', 'SKIPPED'].includes(body.status), 422, 'VALIDATION_FAILED');
  const actedAt = new Date(body.actedAt);
  ensure(
    Number.isFinite(+actedAt) && +actedAt <= +now + 120000 && +actedAt >= +new Date(dose.createdAt),
    422,
    'VALIDATION_FAILED',
  );
  if (body.status === 'SKIPPED') ensure(body.skipReason?.trim(), 422, 'SKIP_REASON_REQUIRED');
  if (dose.status === 'MISSED') ensure(body.lateReason?.trim(), 422, 'LATE_REASON_REQUIRED');
  if (
    dose.claim &&
    String(dose.claim.userId) !== String(user) &&
    +new Date(dose.claim.expiresAt) > +now
  )
    ensure(body.claimConflictAcknowledged === true, 409, 'DOSE_CLAIMED');
  return {
    status: body.status,
    actedAt,
    actedBy: user,
    recordedAt: now,
    updatedAt: now,
    updatedBy: user,
    claim: null,
    ...(body.status === 'SKIPPED' ? { skipReason: body.skipReason.trim() } : {}),
    ...(body.lateReason?.trim() ? { lateReason: body.lateReason.trim() } : {}),
  };
}
export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical(value[k])]),
    );
  return value;
}
