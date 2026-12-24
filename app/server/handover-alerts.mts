import { idText, sameId, type EntityId } from './domain-types.mts';
import { attendedByRecipient } from './notification-recipients.mts';

const hour = 3600000;
export type HandoverAlertKind =
  | 'TASK_SLA_ESCALATED'
  | 'TASK_REMINDER_24H'
  | 'TASK_REMINDER_2H'
  | 'TASK_OVERDUE';
export type AlertTask = {
  _id: EntityId;
  groupId: EntityId;
  assigneeId: EntityId | null;
  createdBy: EntityId;
  /** APPOINTMENT, ERRAND or LAB_TEST; decides whether the care recipient is reminded. */
  type?: unknown;
  assignmentStatus: string;
  executionStatus: string;
  assignmentVersion: number;
  scheduleVersion: number;
  scheduledAt: Date;
  assignedAt?: Date;
  reminderEligibleFrom?: Date;
};
export type AlertMember = { userId: EntityId; role: string };
export type Alert = {
  type: HandoverAlertKind;
  key: string;
  priority: 'NORMAL' | 'HIGH';
  scheduleVersion: number;
  assignmentVersion?: number;
};
const eligibleRoles = ['PRIMARY_ADMIN', 'FAMILY_MEMBER', 'CAREGIVER'];
export function isHandoverAlert(type: string): type is HandoverAlertKind {
  return ['TASK_SLA_ESCALATED', 'TASK_REMINDER_24H', 'TASK_REMINDER_2H', 'TASK_OVERDUE'].includes(
    type,
  );
}
export function isOpen(task: AlertTask) {
  return ['NOT_STARTED', 'IN_PROGRESS'].includes(task.executionStatus);
}
function reminder(type: HandoverAlertKind) {
  return type === 'TASK_REMINDER_24H' || type === 'TASK_REMINDER_2H';
}
export function handoverAlerts(task: AlertTask, now: Date): Alert[] {
  if (!isOpen(task) || !Number.isFinite(+task.scheduledAt)) return [];
  const result: Alert[] = [];
  function add(type: HandoverAlertKind) {
    const assignmentVersion = type === 'TASK_OVERDUE' ? undefined : task.assignmentVersion;
    result.push({
      type,
      key: [type, idText(task.groupId), idText(task._id), task.scheduleVersion, assignmentVersion]
        .filter((part) => part !== undefined)
        .join(':'),
      priority: reminder(type) ? 'NORMAL' : 'HIGH',
      scheduleVersion: task.scheduleVersion,
      ...(assignmentVersion === undefined ? {} : { assignmentVersion }),
    });
  }
  const scheduled = +task.scheduledAt;
  if (
    task.assignmentStatus === 'PENDING_ACCEPTANCE' &&
    task.assigneeId &&
    task.assignedAt instanceof Date &&
    +now >= Math.min(+task.assignedAt + 6 * hour, scheduled - hour)
  )
    add('TASK_SLA_ESCALATED');
  if (
    task.assignmentStatus === 'ACCEPTED' &&
    task.assigneeId &&
    task.reminderEligibleFrom instanceof Date &&
    +now < scheduled
  ) {
    // Never backfill reminder windows already past when the task was accepted or rescheduled.
    // After worker downtime, send only the most recent eligible window.
    const due24 = scheduled - 24 * hour,
      due2 = scheduled - 2 * hour,
      from = +task.reminderEligibleFrom;
    if (+now >= due2) {
      if (from <= due2) add('TASK_REMINDER_2H');
    } else if (+now >= due24 && from <= due24) add('TASK_REMINDER_24H');
  }
  if (+now >= scheduled + 2 * hour) add('TASK_OVERDUE');
  return result;
}
export function alertAudience(type: HandoverAlertKind, task: AlertTask, member: AlertMember) {
  const assigned =
    task.assigneeId !== null &&
    sameId(task.assigneeId, member.userId) &&
    eligibleRoles.includes(member.role);
  // Reminders go to whoever is taking the handover, and to the care recipient for a visit they
  // attend themselves. The care recipient receives no escalation or overdue alert.
  if (reminder(type))
    return assigned || (member.role === 'CARE_RECIPIENT' && attendedByRecipient(task.type));
  const manager =
    member.role === 'PRIMARY_ADMIN' ||
    (member.role === 'FAMILY_MEMBER' && sameId(task.createdBy, member.userId));
  return manager || (type === 'TASK_OVERDUE' && assigned);
}
export function alertVisible(
  alert: { type: HandoverAlertKind; scheduleVersion?: number; assignmentVersion?: number },
  task: AlertTask,
  member: AlertMember,
) {
  if (
    !isOpen(task) ||
    alert.scheduleVersion !== task.scheduleVersion ||
    (alert.type !== 'TASK_OVERDUE' && alert.assignmentVersion !== task.assignmentVersion)
  )
    return false;
  if (alert.type === 'TASK_SLA_ESCALATED' && task.assignmentStatus !== 'PENDING_ACCEPTANCE')
    return false;
  if (reminder(alert.type) && task.assignmentStatus !== 'ACCEPTED') return false;
  return alertAudience(alert.type, task, member);
}
