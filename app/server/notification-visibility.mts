// Whether a stored notification is still current for its recipient, and what it is about.
// Shared by the inbox read model and email delivery so an email is never sent for something the
// inbox would hide. The source details returned here (a handover's title, the name of a person
// asking to join) are the only record details a notification carries, and only for a viewer who
// may read that record.
import type { Database } from './db.mts';
import type { Id, Session } from './http-types.mts';
import { idText, sameId, type TaskAccess } from './domain-types.mts';
import { syntheticOnly } from './app-env.mts';
import { taskReadable } from './rules.mts';
import { alertVisible, isHandoverAlert, type AlertTask } from './handover-alerts.mts';
import {
  currentReminder,
  reminderRoles,
  type ReminderDose,
  type ReminderRegimen,
} from './dose-reminders.mts';

export type VisibleNotification = {
  userId: Id;
  groupId: Id;
  sourceId: Id;
  type: string;
  scheduleVersion?: number;
  assignmentVersion?: number;
};
export type NotificationViewer = { userId: Id; role: string };
export type NotificationSourceType = 'TASK' | 'DOSE' | 'JOIN_REQUEST';
/**
 * What a visible notification points at. `title` is set for handovers only, `applicantName` for
 * join requests only: the applicant is not a member, so no membership can name them.
 */
export type NotificationSource = {
  type: NotificationSourceType;
  title?: string;
  applicantName?: string;
};

const managerRoles = ['PRIMARY_ADMIN', 'FAMILY_MEMBER'];

const taskSource = (task: { title?: unknown }): NotificationSource => ({
  type: 'TASK',
  ...(typeof task.title === 'string' && task.title ? { title: task.title } : {}),
});

/**
 * The record a notification points at, or null when the notification is not (or no longer)
 * visible to this viewer: another person's notification, an unreadable or missing record, or an
 * alert that is no longer current.
 */
export async function notificationSource(
  db: Database,
  n: VisibleNotification,
  viewer: NotificationViewer,
  session?: Session,
): Promise<NotificationSource | null> {
  const opt = session ? { session } : {};
  if (!sameId(n.userId, viewer.userId)) return null;
  if (isHandoverAlert(n.type)) {
    const task = await db
      .collection<AlertTask & { _id: Id; groupId: Id; title?: unknown }>('tasks')
      .findOne({ _id: n.sourceId, groupId: n.groupId }, opt);
    return task &&
      alertVisible(
        {
          type: n.type,
          assignmentVersion: n.assignmentVersion,
          scheduleVersion: n.scheduleVersion,
        },
        task,
        viewer,
      )
      ? taskSource(task)
      : null;
  }
  if (n.type.startsWith('TASK_')) {
    const t = await db
      .collection<TaskAccess & { _id: Id; groupId: Id; title?: unknown }>('tasks')
      .findOne({ _id: n.sourceId, groupId: n.groupId }, opt);
    return t && taskReadable(viewer.role, viewer.userId, t) ? taskSource(t) : null;
  }
  if (n.type === 'DOSE_REMINDER') {
    if (!reminderRoles.includes(viewer.role)) return null;
    const dose = await db
      .collection<ReminderDose & { _id: Id; groupId: Id; medicationId: Id }>('medication_logs')
      .findOne({ _id: n.sourceId, groupId: n.groupId }, opt);
    if (!dose || dose.scheduleVersion !== n.scheduleVersion) return null;
    const regimen = await db
      .collection<ReminderRegimen & { _id: Id; groupId: Id }>('medications')
      .findOne({ _id: dose.medicationId, groupId: n.groupId }, opt);
    return currentReminder(dose, regimen) ? { type: 'DOSE' } : null;
  }
  if (n.type === 'DOSE_MISSED_ALERT') {
    return managerRoles.includes(viewer.role) &&
      (await db
        .collection<{ _id: Id; groupId: Id }>('medication_logs')
        .findOne({ _id: n.sourceId, groupId: n.groupId }, opt))
      ? { type: 'DOSE' }
      : null;
  }
  // A join request concerns admins only, and only while it still waits for a decision.
  if (n.type === 'JOIN_REQUEST') {
    if (viewer.role !== 'PRIMARY_ADMIN') return null;
    const request = await db
      .collection<{ _id: Id; groupId: Id; userId: Id; status: string }>('invite_redemptions')
      .findOne({ _id: n.sourceId, groupId: n.groupId, status: 'PENDING_APPROVAL' }, opt);
    if (!request) return null;
    // Named under the same conditions as in the admin's list of join requests.
    const applicant = await db
      .collection<{
        _id: Id;
        name?: unknown;
        emailVerifiedAt?: unknown;
        disabledAt?: Date | null;
        synthetic?: boolean;
      }>('users')
      .findOne(
        { _id: request.userId, ...syntheticOnly(), disabledAt: null },
        { ...opt, projection: { name: 1, emailVerifiedAt: 1 } },
      );
    return {
      type: 'JOIN_REQUEST',
      ...(applicant?.emailVerifiedAt instanceof Date &&
      typeof applicant.name === 'string' &&
      applicant.name
        ? { applicantName: applicant.name }
        : {}),
    };
  }
  return null;
}

/**
 * How many entries the inbox shows for these notifications. Updates about the same handover
 * make one entry there ("2 earlier updates"), so they count once; a dose reminder or a request
 * to join is an entry of its own. The header badge uses this, so its number is the number of
 * unread entries the person finds when they open the list.
 */
export function inboxEntries(
  rows: ReadonlyArray<{ n: { sourceId: Id }; source: Pick<NotificationSource, 'type'> }>,
): number {
  const handovers = new Set<string>();
  let others = 0;
  for (const { n, source } of rows)
    if (source.type === 'TASK') handovers.add(idText(n.sourceId));
    else others++;
  return handovers.size + others;
}

export async function notificationVisible(
  db: Database,
  n: VisibleNotification,
  viewer: NotificationViewer,
  session?: Session,
): Promise<boolean> {
  return (await notificationSource(db, n, viewer, session)) !== null;
}
