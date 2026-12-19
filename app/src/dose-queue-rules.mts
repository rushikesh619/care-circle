// Offline dose queue rules (Phase 4b, AC-07). Only LOG_MEDICATION_DOSE (Taken or Skipped) is
// queued. Every stored entry is checked field by field, so nothing else can be replayed.
import type { CareCommand } from './CareModules';

/** PENDING waits for a connection; SENDING was in flight (resent with the same key after a
 * restart); NEEDS_REVIEW was refused by the server or expired and is never sent again. */
export type QueueState = 'PENDING' | 'SENDING' | 'NEEDS_REVIEW';
export type DoseAck = {
  status: 'TAKEN' | 'SKIPPED';
  actedAt: string;
  skipReason?: string;
  lateReason?: string;
  claimConflictAcknowledged?: true;
};
export type QueuedDose = {
  key: string;
  group: string;
  doseId: string;
  /** Dose version the action was recorded against (sent as If-Match). */
  version: number;
  body: DoseAck;
  /** Last status the server confirmed, shown next to the pending one. */
  confirmedStatus: 'SCHEDULED' | 'MISSED';
  createdAt: number;
  state: QueueState;
  /** Server error code or EXPIRED, for NEEDS_REVIEW. */
  reason?: string;
};

/** Queued actions are kept for seven days; older ones need review instead of being sent. */
export const QUEUE_LIFETIME_MS = 7 * 86400000;

const id = /^[a-f0-9]{24}$/i;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const record = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const isoTime = (x: unknown): x is string =>
  typeof x === 'string' && Number.isFinite(Date.parse(x)) && new Date(x).toISOString() === x;
const reasonText = (x: unknown): x is string =>
  typeof x === 'string' && x.trim().length >= 1 && x.length <= 500;
const only = (x: Record<string, unknown>, allowed: string[]) =>
  Object.keys(x).every((k) => allowed.includes(k));

function doseAck(x: unknown): DoseAck | null {
  if (
    !record(x) ||
    !only(x, ['status', 'actedAt', 'skipReason', 'lateReason', 'claimConflictAcknowledged']) ||
    (x.status !== 'TAKEN' && x.status !== 'SKIPPED') ||
    !isoTime(x.actedAt) ||
    (x.status === 'SKIPPED') !== (x.skipReason !== undefined) ||
    (x.skipReason !== undefined && !reasonText(x.skipReason)) ||
    (x.lateReason !== undefined && !reasonText(x.lateReason)) ||
    (x.claimConflictAcknowledged !== undefined && x.claimConflictAcknowledged !== true)
  )
    return null;
  return {
    status: x.status,
    actedAt: x.actedAt,
    ...(x.skipReason !== undefined ? { skipReason: x.skipReason } : {}),
    ...(x.lateReason !== undefined ? { lateReason: x.lateReason } : {}),
    ...(x.claimConflictAcknowledged ? { claimConflictAcknowledged: true as const } : {}),
  };
}

/** A stored or new queue entry, or null when any field is missing, extra or invalid. */
export function queuedDose(x: unknown): QueuedDose | null {
  if (
    !record(x) ||
    !only(x, [
      'key',
      'group',
      'doseId',
      'version',
      'body',
      'confirmedStatus',
      'createdAt',
      'state',
      'reason',
    ]) ||
    typeof x.key !== 'string' ||
    !uuid.test(x.key) ||
    typeof x.group !== 'string' ||
    !id.test(x.group) ||
    typeof x.doseId !== 'string' ||
    !id.test(x.doseId) ||
    typeof x.version !== 'number' ||
    !Number.isSafeInteger(x.version) ||
    x.version < 1 ||
    (x.confirmedStatus !== 'SCHEDULED' && x.confirmedStatus !== 'MISSED') ||
    typeof x.createdAt !== 'number' ||
    !Number.isSafeInteger(x.createdAt) ||
    (x.state !== 'PENDING' && x.state !== 'SENDING' && x.state !== 'NEEDS_REVIEW') ||
    (x.reason !== undefined && (typeof x.reason !== 'string' || !/^[A-Z_]{1,64}$/.test(x.reason)))
  )
    return null;
  const body = doseAck(x.body);
  if (!body) return null;
  // A late recording (MISSED) always carries its reason, as the server requires.
  if (x.confirmedStatus === 'MISSED' && !body.lateReason) return null;
  return {
    key: x.key,
    group: x.group,
    doseId: x.doseId,
    version: x.version,
    body,
    confirmedStatus: x.confirmedStatus,
    createdAt: x.createdAt,
    state: x.state,
    ...(x.reason !== undefined ? { reason: x.reason } : {}),
  };
}

/** The request a queued entry replays: same idempotency key, version and payload. */
export function doseCommand(q: QueuedDose): CareCommand {
  return {
    path: '/medication-logs/' + q.doseId + '/ack',
    method: 'POST',
    body: { ...q.body },
    version: q.version,
    key: q.key,
    group: q.group,
  };
}

/** Any entry for a dose, whatever its state, blocks a second action on it until discarded. */
export function entryForDose(queue: readonly QueuedDose[], doseId: string) {
  return queue.find((q) => q.doseId === doseId);
}

export function expiredEntry(q: QueuedDose, now = Date.now()) {
  return q.createdAt > now + 120000 || now - q.createdAt > QUEUE_LIFETIME_MS;
}

/** Entries to send, oldest first; SENDING ones are resent with the same key. */
export function replayOrder(queue: readonly QueuedDose[]) {
  return queue.filter((q) => q.state !== 'NEEDS_REVIEW').sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * What a failed replay means: "stop" keeps the entry and ends this replay (connection lost,
 * signed out, rate limited, server unavailable, or an authenticator confirmation is needed first);
 * "revoked" means the account lost access to the care circle (AC-05): the entry and every other
 * entry of that circle are removed unsent and the circle's cached records are dropped; "review"
 * keeps it for the user and never resends it (the server refused this action: conflict or
 * validation).
 */
export function replayFailure(status: number | null, code?: string): 'stop' | 'revoked' | 'review' {
  if (status === null || status === 401 || status === 429 || status >= 500) return 'stop';
  if (status === 403 && code === 'MFA_REQUIRED') return 'stop';
  if (status === 403 && (code === 'NOT_GROUP_MEMBER' || code === 'CONSENT_REQUIRED'))
    return 'revoked';
  return 'review';
}

/** Counts-only notice for actions removed because access ended; no dose or circle details. */
export function revokedNotice(count: number) {
  return (
    (count === 1 ? '1 offline dose action was' : count + ' offline dose actions were') +
    ' removed without being recorded: you no longer have access to that care circle.'
  );
}

/** Counts-only question when another account left unsent actions on this device. */
export function otherAccountQuestion(count: number) {
  return (
    'This device holds ' +
    (count === 1 ? '1 unsent offline dose action' : count + ' unsent offline dose actions') +
    ' saved by another account. Continue and delete ' +
    (count === 1 ? 'it' : 'them') +
    '? Choose Cancel to sign out so that account can sign in and send ' +
    (count === 1 ? 'it.' : 'them.')
  );
}

/** "Current record: Taken at 08:05 by Asha" for a refused action, from the latest snapshot. */
export function currentRecord(
  d: { status: string; actedAt?: string; actedBy?: string },
  nameOf: (userId: string) => string | undefined,
  fmt: (iso: string) => string,
) {
  const status = d.status.charAt(0) + d.status.slice(1).toLowerCase();
  const who = d.actedBy ? nameOf(d.actedBy) : undefined;
  return (
    'Current record: ' +
    status +
    (d.actedAt && d.status !== 'SCHEDULED' ? ' at ' + fmt(d.actedAt) : '') +
    (who ? ' by ' + who : '') +
    '.'
  );
}

/** "Taken — pending sync" / "Skipped — needs review", as shown on the dose card. */
export function overlayLabel(q: QueuedDose) {
  const what = q.body.status === 'TAKEN' ? 'Taken' : 'Skipped';
  return what + (q.state === 'NEEDS_REVIEW' ? ' — needs review' : ' — pending sync');
}

/** Plain words for the review reasons the server can give for a dose action. */
export function reviewReason(code: string | undefined) {
  switch (code) {
    case 'EXPIRED':
      return 'Not sent within seven days.';
    case 'DOSE_ALREADY_RESOLVED':
      return 'Someone already recorded this dose.';
    case 'VERSION_CONFLICT':
      return 'The dose changed after your offline copy was taken.';
    case 'DOSE_CLAIMED':
      return 'Another member claimed this dose.';
    case 'NOT_GROUP_MEMBER':
    case 'FORBIDDEN':
    case 'FORBIDDEN_RESOURCE_OWNER':
      return 'You no longer have access to record this dose.';
    case 'RESOURCE_NOT_FOUND':
      return 'This dose no longer exists.';
    default:
      return 'The server did not accept this action' + (code ? ' (' + code + ').' : '.');
  }
}
