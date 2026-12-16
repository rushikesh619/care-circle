// Whether a stored notification is still current for its recipient. Shared by the inbox read
// model and email delivery so an email is never sent for something the inbox would hide.
import type { Database } from './db.mts';
import type { Id, Session } from './http-types.mts';
import { sameId, type TaskAccess } from './domain-types.mts';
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

const managerRoles = ['PRIMARY_ADMIN', 'FAMILY_MEMBER'];

export async function notificationVisible(
  db: Database,
  n: VisibleNotification,
  viewer: NotificationViewer,
  session?: Session,
): Promise<boolean> {
  const opt = session ? { session } : {};
  if (!sameId(n.userId, viewer.userId)) return false;
  if (isHandoverAlert(n.type)) {
    const task = await db
      .collection<AlertTask & { _id: Id; groupId: Id }>('tasks')
      .findOne({ _id: n.sourceId, groupId: n.groupId }, opt);
    return (
      !!task &&
      alertVisible(
        {
          type: n.type,
          assignmentVersion: n.assignmentVersion,
          scheduleVersion: n.scheduleVersion,
        },
        task,
        viewer,
      )
    );
  }
  if (n.type.startsWith('TASK_')) {
    const t = await db
      .collection<TaskAccess & { _id: Id; groupId: Id }>('tasks')
      .findOne({ _id: n.sourceId, groupId: n.groupId }, opt);
    return !!t && taskReadable(viewer.role, viewer.userId, t);
  }
  if (n.type === 'DOSE_REMINDER') {
    if (!reminderRoles.includes(viewer.role)) return false;
    const dose = await db
      .collection<ReminderDose & { _id: Id; groupId: Id; medicationId: Id }>('medication_logs')
      .findOne({ _id: n.sourceId, groupId: n.groupId }, opt);
    if (!dose || dose.scheduleVersion !== n.scheduleVersion) return false;
    const regimen = await db
      .collection<ReminderRegimen & { _id: Id; groupId: Id }>('medications')
      .findOne({ _id: dose.medicationId, groupId: n.groupId }, opt);
    return currentReminder(dose, regimen);
  }
  if (n.type === 'DOSE_MISSED_ALERT') {
    return (
      managerRoles.includes(viewer.role) &&
      !!(await db
        .collection<{ _id: Id; groupId: Id }>('medication_logs')
        .findOne({ _id: n.sourceId, groupId: n.groupId }, opt))
    );
  }
  return false;
}
