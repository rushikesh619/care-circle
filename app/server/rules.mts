import {
  sameId,
  isRecord,
  type EntityId,
  type TaskAccess,
  type DateValue,
} from './domain-types.mts';
export class Fault extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}
export function ensure(ok: unknown, status: number, code: string): asserts ok {
  if (!ok) throw new Fault(status, code);
}
export const roles = ['PRIMARY_ADMIN', 'FAMILY_MEMBER', 'CARE_RECIPIENT', 'CAREGIVER'];
export const taskReadable = (role: string, user: EntityId, task: TaskAccess) =>
  roles.includes(role) && (role !== 'CAREGIVER' || sameId(task.assigneeId, user));
export const taskWritable = (role: string, user: EntityId, task: TaskAccess) =>
  ['PRIMARY_ADMIN', 'FAMILY_MEMBER', 'CAREGIVER'].includes(role) &&
  sameId(task.assigneeId, user) &&
  task.assignmentStatus === 'ACCEPTED' &&
  !['COMPLETED', 'CANCELLED'].includes(task.executionStatus ?? '');
type DoseRecord = {
  doseType: string;
  status: string;
  createdAt: DateValue;
  claim?: { userId: EntityId; expiresAt: DateValue } | null;
};
type DoseAcknowledgment = {
  status: string;
  actedAt: DateValue;
  skipReason?: string;
  lateReason?: string;
  claimConflictAcknowledged?: boolean;
};
export function dosePatch(
  dose: DoseRecord,
  body: DoseAcknowledgment,
  user: EntityId,
  now = new Date(),
) {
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
  if (dose.claim && !sameId(dose.claim.userId, user) && +new Date(dose.claim.expiresAt) > +now)
    ensure(body.claimConflictAcknowledged === true, 409, 'DOSE_CLAIMED');
  return {
    status: body.status,
    actedAt,
    actedBy: user,
    recordedAt: now,
    updatedAt: now,
    updatedBy: user,
    claim: null,
    ...(body.status === 'SKIPPED' ? { skipReason: body.skipReason!.trim() } : {}),
    ...(body.lateReason?.trim() ? { lateReason: body.lateReason.trim() } : {}),
  };
}
export function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    const values: unknown[] = value;
    return values.map(canonical);
  }
  if (isRecord(value))
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical(value[k])]),
    );
  return value;
}
