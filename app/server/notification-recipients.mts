// Who is told about a change to a handover (owner decision, 25 Dec 2026).
//
// A notification follows the person who made the change, up the role hierarchy:
//   caregiver      -> every family member and every admin
//   family member  -> every admin
//   admin          -> nobody above
// The creator and the current assignee of the handover are told as well, whatever their level,
// and nobody is told about their own action. People at the same level as the actor are not told
// unless they are the creator or the assignee.
//
// A caregiver is only ever told about a handover assigned to them, because that is the only
// handover a caregiver may read. The care recipient is outside the hierarchy: by default they
// are told only when one of the visits they attend is cancelled or moved, and they receive the
// full set once they turn on "Tell me about all updates".
//
// Pure functions: the callers load the circle's members and write the notification rows.
import { idText, isRecord, sameId, type EntityId } from './domain-types.mts';

export const handoverEvents = [
  'TASK_CREATED',
  'TASK_ASSIGNED',
  'TASK_UNASSIGNED',
  'TASK_ACCEPTED',
  'TASK_DECLINED',
  'TASK_NOTE_ADDED',
  'TASK_COMPLETED',
  'TASK_CORRECTED',
  'TASK_CANCELLED',
  'TASK_RESCHEDULED',
] as const;
export type HandoverEvent = (typeof handoverEvents)[number];

export type RecipientMember = {
  userId: EntityId;
  role: string;
  /** The care recipient's "Tell me about all updates" choice. Ignored for other roles. */
  allUpdates?: boolean;
};
export type HandoverChange = {
  type: HandoverEvent;
  actorId: EntityId;
  /** The actor's role when they are not (or no longer) among `members`. */
  actorRole?: string;
  /** The handover as it stands after the change. */
  task: { createdBy: EntityId | null; assigneeId: EntityId | null; type?: unknown };
  /** Who held the handover before an assignment change, when someone did. */
  previousAssigneeId?: EntityId | null;
};
export type HandoverRecipient<Id extends EntityId = EntityId> = {
  userId: Id;
  type: HandoverEvent;
};

const managerRoles = ['PRIMARY_ADMIN', 'FAMILY_MEMBER'];
/** Handover types the care recipient takes part in in person. An errand is run for them. */
export const attendedTaskTypes: readonly string[] = ['APPOINTMENT', 'LAB_TEST'];
/** What the care recipient is told by default, and only for a visit they attend. */
export const careRecipientDefaults: readonly HandoverEvent[] = [
  'TASK_RESCHEDULED',
  'TASK_CANCELLED',
];

/** The roles above `role` in the hierarchy. An unknown role counts as the lowest level. */
export function rolesAbove(role: string | undefined): string[] {
  if (role === 'PRIMARY_ADMIN') return [];
  if (role === 'FAMILY_MEMBER') return ['PRIMARY_ADMIN'];
  return [...managerRoles];
}

export const attendedByRecipient = (taskType: unknown) =>
  typeof taskType === 'string' && attendedTaskTypes.includes(taskType);

/** The stored "Tell me about all updates" choice; absent or malformed values mean off. */
export const wantsAllUpdates = (storedPreferences: unknown) =>
  isRecord(storedPreferences) && storedPreferences.allUpdates === true;

/**
 * The members to notify about one change, each with the notification type they receive.
 * Creating a handover with an assignee tells the assignee it is assigned to them; a
 * reassignment tells the previous holder it was taken away.
 */
export function handoverRecipients<M extends RecipientMember>(
  change: HandoverChange,
  members: readonly M[],
): HandoverRecipient<M['userId']>[] {
  const actor = members.find((m) => sameId(m.userId, change.actorId)),
    above = rolesAbove(change.actorRole ?? actor?.role),
    { assigneeId, createdBy } = change.task,
    previous = change.previousAssigneeId ?? null;
  const result: HandoverRecipient<M['userId']>[] = [],
    seen = new Set<string>();
  for (const m of members) {
    const key = idText(m.userId);
    if (seen.has(key) || sameId(m.userId, change.actorId)) continue;
    seen.add(key);
    const isAssignee = assigneeId !== null && sameId(m.userId, assigneeId),
      wasAssignee = previous !== null && !isAssignee && sameId(m.userId, previous),
      isCreator = createdBy !== null && sameId(m.userId, createdBy);
    let told = false;
    if (m.role === 'CARE_RECIPIENT')
      told =
        m.allUpdates === true ||
        (careRecipientDefaults.includes(change.type) && attendedByRecipient(change.task.type));
    else if (m.role === 'CAREGIVER') told = isAssignee;
    else if (managerRoles.includes(m.role))
      told = isAssignee || wasAssignee || isCreator || above.includes(m.role);
    if (!told) continue;
    let type: HandoverEvent = change.type;
    if (change.type === 'TASK_CREATED' && isAssignee) type = 'TASK_ASSIGNED';
    else if (change.type === 'TASK_ASSIGNED' && wasAssignee) type = 'TASK_UNASSIGNED';
    result.push({ userId: m.userId, type });
  }
  return result;
}
