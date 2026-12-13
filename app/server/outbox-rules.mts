import { sameId, type DocumentAccess, type EntityId, type TaskAccess } from './domain-types.mts';
import { roles, taskReadable } from './rules.mts';
import { canReadDocument } from './vault-rules.mts';

export type SignalMember = { userId: EntityId; role: string };
export type SignalSource =
  | { kind: 'GROUP' | 'MEMBERSHIP' | 'INVITE' | 'MEDICATION' | 'DOSE' | 'EMERGENCY_NOTE' }
  | { kind: 'TASK'; task: TaskAccess & { createdBy?: EntityId } }
  | { kind: 'DOCUMENT'; document: DocumentAccess };

export function maySignal(member: SignalMember, source: SignalSource, eventType: string) {
  if (!roles.includes(member.role)) return false;
  switch (source.kind) {
    case 'INVITE':
      return member.role === 'PRIMARY_ADMIN';
    case 'TASK': {
      if (!taskReadable(member.role, member.userId, source.task)) return false;
      const assigned =
        ['PRIMARY_ADMIN', 'FAMILY_MEMBER', 'CAREGIVER'].includes(member.role) &&
        sameId(source.task.assigneeId, member.userId);
      const manager =
        member.role === 'PRIMARY_ADMIN' ||
        (member.role === 'FAMILY_MEMBER' && sameId(source.task.createdBy, member.userId));
      if (eventType.startsWith('TASK_REMINDER_')) return assigned;
      if (eventType === 'TASK_SLA_ESCALATED') return manager;
      if (eventType === 'TASK_OVERDUE') return manager || assigned;
      return true;
    }
    case 'DOCUMENT':
      return canReadDocument(member.role, member.userId, source.document, true);
    case 'DOSE':
      return (
        eventType !== 'DOSE_MISSED_ALERT' ||
        ['PRIMARY_ADMIN', 'FAMILY_MEMBER'].includes(member.role)
      );
    default:
      return true;
  }
}

export const maxOutboxAttempts = 8;
export function retryDelay(attempt: number) {
  return Math.min(300000, 1000 * 2 ** Math.max(0, Math.min(attempt - 1, 12)));
}
