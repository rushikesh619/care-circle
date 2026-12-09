import { sameId, type EntityId } from './domain-types.mts';

export const reminderRoles = ['PRIMARY_ADMIN', 'FAMILY_MEMBER', 'CAREGIVER', 'CARE_RECIPIENT'];
export const reminderWindowMs = 45 * 60000;
export type ReminderDose = {
  medicationId: EntityId;
  groupId: EntityId;
  doseType: string;
  status: string;
  activeSlot?: boolean;
  scheduleVersion: number;
  scheduledAt: Date;
  reminderState: string;
};
export type ReminderRegimen = {
  _id: EntityId;
  groupId: EntityId;
  isActive: boolean;
  scheduleVersion: number;
};
export function currentReminder(dose: ReminderDose, regimen: ReminderRegimen | null) {
  return (
    !!regimen &&
    sameId(dose.medicationId, regimen._id) &&
    sameId(dose.groupId, regimen.groupId) &&
    regimen.isActive &&
    regimen.scheduleVersion === dose.scheduleVersion &&
    dose.doseType === 'SCHEDULED' &&
    dose.activeSlot === true &&
    dose.status === 'SCHEDULED'
  );
}
export function reminderDue(dose: ReminderDose, regimen: ReminderRegimen | null, now: Date) {
  const elapsed = +now - +dose.scheduledAt;
  return (
    currentReminder(dose, regimen) &&
    dose.reminderState === 'PENDING' &&
    elapsed >= 0 &&
    elapsed < reminderWindowMs
  );
}
