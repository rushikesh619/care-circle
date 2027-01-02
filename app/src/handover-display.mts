// How handover states and note severities look on a card: a colour tone per status, so a
// cancelled handover never reads like a completed one, and the note count by severity.

export type Tone = 'neutral' | 'info' | 'progress' | 'success' | 'accepted' | 'warning' | 'danger';

const tones: Record<string, Tone> = {
  // Execution
  NOT_STARTED: 'neutral',
  IN_PROGRESS: 'progress',
  COMPLETED: 'success',
  CANCELLED: 'danger',
  // Assignment
  UNASSIGNED: 'warning',
  PENDING_ACCEPTANCE: 'info',
  ACCEPTED: 'accepted',
};

/** The colour tone of an execution or assignment status; an unknown status is neutral. */
export const statusTone = (status: string): Tone => tones[status] ?? 'neutral';

export type NoteSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
/** Most severe first, the order counts are listed in. */
export const noteSeverityOrder: readonly NoteSeverity[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
export const noteSeverityLabels: Record<NoteSeverity, string> = {
  LOW: 'Low',
  MEDIUM: 'Medium',
  HIGH: 'High',
  CRITICAL: 'Critical',
};

export type NoteSummary = Record<NoteSeverity | 'UNRATED' | 'total', number>;

/** "3 notes: 1 Critical, 2 Low" — the summary in words, for screen readers. */
export function noteSummaryText(s: NoteSummary): string {
  const parts = noteSeverityOrder
    .filter((k) => s[k] > 0)
    .map((k) => s[k] + ' ' + noteSeverityLabels[k]);
  if (s.UNRATED > 0) parts.push(s.UNRATED + ' without severity');
  return (
    (s.total === 1 ? '1 note' : s.total + ' notes') + (parts.length ? ': ' + parts.join(', ') : '')
  );
}
