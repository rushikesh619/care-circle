// Deliberate field and value allowlists. Never serialize arbitrary DB rows or nested payloads.
const identifiers =
  '_id groupId userId taskId medicationId logId uploadId uploadedBy committedDocId entityId aggregateId sourceId referenceId assigneeId createdBy actorId linkedTaskId consentId';
const dates =
  'createdAt updatedAt scheduledAt occurredAt recordedAt expiresAt archivedAt purgeAfter purgedAt purgingAt storageDeletedAt cleanupAt removedAt joinedAt startAt endAt nextAttemptAt publishedAt actedAt modifiedAt';
const numbers =
  'version assignmentVersion scheduleVersion membershipVersion activeMemberCount activeAdminCount previousVersion newVersion attempts recipientCount sizeBytes revision';
const flags =
  'synthetic isArchived legalHold sharedWithCaregivers isActive activeSlot isDone requiresDocumentUpload mfaEnabled';
const codes =
  'role status state type category eventType action entityType aggregateType actorType sourceType assignmentStatus executionStatus reminderState doseType scanState frequencyType previousStatus newStatus publishOutcome authorityType operation summaryProvenance';
export const fieldSets = {
  users: '_id synthetic createdAt updatedAt version mfaEnabled',
  care_groups:
    '_id synthetic status timezone version membershipVersion activeMemberCount activeAdminCount consentId createdBy createdAt updatedAt',
  consent_records: '_id groupId authorityType recordedAt',
  group_memberships: '_id groupId userId role version joinedAt removedAt createdAt updatedAt',
  tasks:
    '_id groupId type scheduledAt assigneeId assignmentStatus executionStatus assignmentVersion scheduleVersion requiresDocumentUpload version createdBy createdAt updatedAt checklist',
  task_notes: '_id groupId taskId actorId createdAt occurredAt',
  task_assignment_history: '_id groupId taskId assignmentVersion assigneeId createdAt occurredAt',
  task_outcome_revisions: '_id groupId taskId revision createdAt recordedAt',
  medications:
    '_id groupId frequencyType startAt endAt timezone scheduleVersion isActive version createdBy createdAt updatedAt',
  medication_revisions: '_id groupId medicationId scheduleVersion version createdAt',
  medication_logs:
    '_id groupId medicationId scheduleVersion doseType activeSlot scheduledAt status reminderState version actedAt createdAt updatedAt',
  dose_history:
    '_id groupId logId previousVersion newVersion previousStatus newStatus actorId recordedAt',
  medical_documents:
    '_id groupId uploadId uploadedBy linkedTaskId assignmentVersion version category mimeType sizeBytes checksum objectKey objectVersion scanState isArchived legalHold sharedWithCaregivers summaryProvenance archivedAt purgeAfter purgingAt purgedAt storageDeletedAt createdAt updatedAt',
  upload_sessions:
    '_id groupId uploadedBy committedDocId linkedTaskId assignmentVersion state version mimeType sizeBytes checksum stagingKey objectKey objectVersion scanState expiresAt cleanupAt purgeAfter createdAt updatedAt',
  notifications:
    '_id groupId userId sourceId type state version assignmentVersion scheduleVersion createdAt updatedAt',
  timeline_entries:
    '_id groupId sourceType referenceId type actorType actorId occurredAt createdAt',
  audit_logs: '_id groupId entityId entityType actorType actorId action occurredAt',
  outbox_events:
    '_id groupId aggregateId aggregateType eventType state attempts recipientCount publishOutcome nextAttemptAt publishedAt createdAt',
  sync_signals: '_id groupId userId updatedAt',
  privacy_requests: '_id userId type status version createdAt updatedAt',
};
const has = (list, key) => list.split(' ').includes(key);
const objectId = (value) =>
  typeof value === 'string' && /^[a-f0-9]{24}$/.test(value) ? value : undefined;
export function safeScalar(key, value) {
  if (value === null) return null;
  if (has(identifiers, key))
    return objectId(
      typeof value === 'string'
        ? value
        : value?.constructor?.name === 'ObjectId'
          ? value.toHexString()
          : undefined,
    );
  if (has(dates, key))
    return value instanceof Date && Number.isFinite(+value) ? value.toISOString() : undefined;
  if (has(numbers, key)) return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
  if (has(flags, key)) return typeof value === 'boolean' ? value : undefined;
  if (has(codes, key))
    return typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(value) ? value : undefined;
  if (key === 'timezone')
    return typeof value === 'string' && /^[A-Za-z_]+(?:\/[A-Za-z_]+){1,3}$/.test(value)
      ? value
      : undefined;
  if (key === 'mimeType')
    return ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'].includes(value)
      ? value
      : undefined;
  if (key === 'checksum')
    return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : undefined;
  if (key === 'objectKey' || key === 'stagingKey') return safeObjectKey(value);
  if (key === 'objectVersion') return safeVersion(value);
  return undefined;
}
export function safeObjectKey(value) {
  // Keys are generated by the isolated storage tests. No arbitrary filenames/URLs.
  return typeof value === 'string' &&
    /^(?:staging|validated|qa-recovery)\/[a-f0-9-]{24,36}(?:-neighbor)?$/.test(value)
    ? value
    : undefined;
}
export function safeVersion(value) {
  if (typeof value !== 'string') return undefined;
  if (process.env.QA_INFRA_MODE === 'real')
    return /^[A-Za-z0-9._+=/-]{24,128}$/.test(value) ? value : undefined;
  return /^[a-f0-9-]{24,64}$/i.test(value) ? value : undefined;
}
export function projectRecord(name, row) {
  const fields = fieldSets[name];
  if (!Object.hasOwn(fieldSets, name)) throw new Error('Evidence collection is not allowlisted');
  const projected = {};
  for (const key of fields.split(' ')) {
    if (key === 'checklist') {
      if (Array.isArray(row.checklist))
        projected.checklist = row.checklist.slice(0, 100).map((x) => ({
          id: safeScalar('_id', x.id),
          isDone: safeScalar('isDone', x.isDone),
          modifiedAt: safeScalar('modifiedAt', x.modifiedAt),
        }));
      continue;
    }
    const value = safeScalar(key, row[key]);
    if (value !== undefined) projected[key] = value;
  }
  return projected;
}
export function referenceStatus(doc, present, knownMissing) {
  if (doc.purgedAt) return present ? 'PURGED_OBJECT_PRESENT' : 'PURGED_OBJECT_ABSENT';
  if (doc.purgingAt) return 'PURGE_INCOMPLETE';
  if (present) return 'PRESENT';
  if (doc.isArchived && knownMissing) return 'EXPECTED_MISSING_ARCHIVE';
  return 'UNEXPECTED_MISSING';
}
