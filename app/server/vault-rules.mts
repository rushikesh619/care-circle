import { ensure, taskWritable } from './rules.mts';
import { scanAccepted } from './vault-scanner.mts';
import { createHash } from 'node:crypto';
export const MAX_FILE = 15 * 1024 * 1024;
export const mimeTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
export const categories = [
  'PRESCRIPTION',
  'LAB_REPORT',
  'DISCHARGE_SUMMARY',
  'SCAN_IMAGING',
  'INSURANCE',
  'OTHER',
];
import {
  sameId as same,
  type EntityId,
  type DocumentAccess,
  type EvidenceDocument,
  type EvidenceTask,
  type TaskAccess,
  type FileDescriptor,
} from './domain-types.mts';
export const archiveManager = (role: string, user: EntityId, d: DocumentAccess) =>
  role === 'PRIMARY_ADMIN' || (role === 'FAMILY_MEMBER' && same(user, d.uploadedBy));
export function canReadDocument(role: string, user: EntityId, d: DocumentAccess, archived = false) {
  if (d.purgedAt || d.purgingAt || !scanAccepted(d.scanState)) return false;
  if (d.isArchived) return archived && archiveManager(role, user, d);
  return (
    ['PRIMARY_ADMIN', 'FAMILY_MEMBER', 'CARE_RECIPIENT'].includes(role) ||
    (role === 'CAREGIVER' && d.sharedWithCaregivers === true)
  );
}
export const canBindTask = (
  role: string,
  user: EntityId,
  t: TaskAccess | null | undefined,
  version: number,
) => !!t && taskWritable(role, user, t) && t.assignmentVersion === version;
export function inspectBytes(bytes: unknown, expected: FileDescriptor) {
  ensure(
    Buffer.isBuffer(bytes) &&
      bytes.length > 0 &&
      bytes.length <= MAX_FILE &&
      bytes.length === expected.sizeBytes,
    422,
    'FILE_SIZE_MISMATCH',
  );
  ensure(
    createHash('sha256').update(bytes).digest('hex') === expected.checksum.toLowerCase(),
    422,
    'FILE_CHECKSUM_MISMATCH',
  );
  const ascii = (a: number, b: number) => bytes.subarray(a, b).toString('ascii');
  const type = expected.mimeType;
  const valid =
    type === 'application/pdf'
      ? ascii(0, 5) === '%PDF-' && /%%EOF\s*$/.test(bytes.subarray(-1024).toString('latin1'))
      : type === 'image/jpeg'
        ? bytes[0] === 255 &&
          bytes[1] === 216 &&
          bytes[2] === 255 &&
          bytes.at(-2) === 255 &&
          bytes.at(-1) === 217
        : type === 'image/png'
          ? bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
            bytes.subarray(-12).equals(Buffer.from('0000000049454e44ae426082', 'hex'))
          : type === 'image/webp'
            ? bytes.length >= 20 &&
              ascii(0, 4) === 'RIFF' &&
              ascii(8, 12) === 'WEBP' &&
              bytes.readUInt32LE(4) + 8 === bytes.length
            : false;
  ensure(valid, 415, 'FILE_SIGNATURE_MISMATCH');
}

export function validEvidence(
  d: EvidenceDocument | null | undefined,
  t: EvidenceTask,
  u: EntityId,
) {
  return (
    !!d &&
    same(d.groupId, t.groupId) &&
    same(d.linkedTaskId, t._id) &&
    same(d.uploadedBy, u) &&
    d.assignmentVersion === t.assignmentVersion &&
    scanAccepted(d.scanState) &&
    !d.isArchived &&
    !d.purgedAt &&
    !d.purgingAt &&
    !!d.objectVersion
  );
}
