// Shared persistence-boundary types for the strictly typed server modules.
export type EntityId = string | { toHexString(): string };
export type DateValue = string | number | Date;
export type Role = 'PRIMARY_ADMIN' | 'FAMILY_MEMBER' | 'CARE_RECIPIENT' | 'CAREGIVER';
export type TaskAccess = {
  assigneeId?: EntityId | null;
  assignmentStatus?: string;
  executionStatus?: string;
  assignmentVersion?: number;
};
export type EvidenceTask = TaskAccess & {
  _id: EntityId;
  groupId: EntityId;
  assignmentVersion: number;
};
export type DocumentAccess = {
  uploadedBy: EntityId;
  scanState?: string;
  isArchived?: boolean;
  sharedWithCaregivers?: boolean;
  purgedAt?: Date | null;
  purgingAt?: Date | null;
};
export type EvidenceDocument = DocumentAccess & {
  groupId: EntityId;
  linkedTaskId?: EntityId | null;
  assignmentVersion?: number;
  objectVersion?: string;
};
export type FileDescriptor = { sizeBytes: number; checksum: string; mimeType: string };
export function idText(value: EntityId | null | undefined): string {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  return typeof value === 'string' ? value : value.toHexString();
}
export const sameId = (a: EntityId | null | undefined, b: EntityId | null | undefined) =>
  idText(a) === idText(b);
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
