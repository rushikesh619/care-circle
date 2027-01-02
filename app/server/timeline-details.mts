// Allowlisted presentation fields only; never serialize a raw source or document identifier.
const text = (v: unknown, max = 2000) =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;
const human = (v: unknown) => (typeof v === 'string' ? v.replaceAll('_', ' ') : undefined);
type TimelineContext = {
  task?: {
    title?: string;
    type?: string;
    scheduledAt?: string | Date;
    location?: { facilityName?: string; doctorName?: string };
  };
  outcome?: {
    summaryNote?: string;
    revision?: number;
    completedAt?: Date | string;
    noDocumentReason?: string;
    incompleteChecklistReason?: string;
  };
  medication?: {
    name: string;
    dosage: string;
    frequencyType: string;
    fixedTimes?: string[];
    intervalHours?: number;
    minIntervalHours?: number;
    timezone?: string;
    source?: string;
    startAt?: Date | string;
    endAt?: Date | string | null;
    scheduleVersion?: number;
    isActive?: boolean;
    instructions?: string;
  };
  revisionReason?: string;
  groupName?: string;
  memberName?: string;
  memberSnapshot?: { role?: string; relationLabel?: string };
};
export function eventDetails(
  entry: { sourceType: string; entryType?: string; summary?: string },
  {
    task,
    outcome,
    medication,
    revisionReason,
    groupName,
    memberName,
    memberSnapshot,
  }: TimelineContext = {},
) {
  const details: { label: string; value: string; kind: 'TEXT' | 'DATETIME' }[] = [];
  let sourceTitle: string | undefined,
    summary: string | undefined,
    detailBasis: 'PARTIAL' | 'EVENT' = 'PARTIAL';
  const add = (label: string, value: unknown, kind: 'TEXT' | 'DATETIME' = 'TEXT') => {
    if (kind === 'DATETIME') {
      if (
        !(typeof value === 'string' || typeof value === 'number' || value instanceof Date) ||
        !value
      )
        return;
      const d = new Date(value);
      if (!Number.isFinite(+d)) return;
      value = d.toISOString();
    }
    if (typeof value === 'number') value = String(value);
    const safe = text(value);
    if (safe) details.push({ label, value: safe, kind });
  };
  if (entry.sourceType === 'TASK' && task) {
    sourceTitle = text(task.title, 200);
    add('Handover type', human(task.type));
    add('Scheduled time', task.scheduledAt, 'DATETIME');
    add('Facility', task.location?.facilityName);
    add('Clinician', task.location?.doctorName);
    if (outcome) {
      detailBasis = 'EVENT';
      summary = text(outcome.summaryNote);
      add('Outcome revision', outcome.revision);
      add('Completed at', outcome.completedAt, 'DATETIME');
      add('Evidence exception', outcome.noDocumentReason);
      add('Incomplete checklist reason', outcome.incompleteChecklistReason);
      add('Correction reason', entry.entryType === 'TASK_CORRECTED' ? revisionReason : undefined);
    }
  } else if (entry.sourceType === 'MEDICATION' && medication) {
    detailBasis = 'EVENT';
    sourceTitle = text(medication.name, 200);
    add('Recorded dose', medication.dosage);
    add('Schedule type', human(medication.frequencyType));
    if (medication.frequencyType === 'FIXED_TIMES')
      add('Recorded times', medication.fixedTimes?.join(', '));
    if (medication.frequencyType === 'INTERVAL_HOURS' && medication.intervalHours !== undefined)
      add('Recorded interval', medication.intervalHours + ' hours');
    if (medication.frequencyType === 'PRN' && medication.minIntervalHours !== undefined)
      add('Recorded warning interval', medication.minIntervalHours + ' hours');
    add('Timezone', medication.timezone);
    add('Recorded source', medication.source);
    add('Start', medication.startAt, 'DATETIME');
    add('End (exclusive)', medication.endAt, 'DATETIME');
    add('Schedule revision', medication.scheduleVersion);
    add('Status', medication.isActive ? 'Active at event' : 'Stopped at event');
    if (entry.entryType === 'MEDICATION_STOPPED') add('Stop reason', revisionReason);
    summary = text(medication.instructions);
  } else if (entry.sourceType === 'MEMBERSHIP') {
    sourceTitle = text(memberName, 200);
    if (memberSnapshot) {
      detailBasis = 'EVENT';
      add('Role at event', human(memberSnapshot.role));
      add('Relationship at event', memberSnapshot.relationLabel);
    }
  } else if (entry.entryType === 'GROUP_CREATED') {
    if (groupName) {
      sourceTitle = text(groupName, 200);
      detailBasis = 'EVENT';
    }
  } else if (entry.sourceType === 'EMERGENCY_NOTE') {
    summary = text(entry.summary);
    if (summary) detailBasis = 'EVENT';
  }
  return { sourceTitle, summary, detailBasis, details };
}
