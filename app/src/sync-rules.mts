// Rules for the Sync chip in the header and the drawer it opens: what the chip says, how a
// change that was not confirmed is named, and how an offline dose action is described. Pure, so
// every rule is unit-tested. Nothing here sends, keeps or discards anything.
import type { QueuedDose } from './dose-queue-rules.mts';

export type SyncKind = 'saved' | 'offline' | 'waiting' | 'attention';
export type SyncTone = 'neutral' | 'info' | 'warning' | 'danger';
export type SyncIcon = 'check' | 'offline' | 'clock' | 'alert';

export type SyncFacts = {
  online: boolean;
  /** A change whose answer did not arrive, or that the server refused, is being held. */
  held: boolean;
  queue: readonly Pick<QueuedDose, 'state'>[];
};
export type SyncState = {
  kind: SyncKind;
  /** The words on the chip. */
  label: string;
  tone: SyncTone;
  icon: SyncIcon;
  /** Offline dose actions waiting to be sent. */
  waiting: number;
  /** Things only the person can settle: the held change and refused offline actions. */
  attention: number;
};

const people = (n: number, one: string, many: string) => (n === 1 ? one : many);

/**
 * What the chip says. Something only the person can settle comes first, then being offline,
 * then actions waiting to be sent; otherwise everything is saved.
 */
export function syncState(facts: SyncFacts): SyncState {
  const review = facts.queue.filter((q) => q.state === 'NEEDS_REVIEW').length,
    waiting = facts.queue.length - review,
    attention = review + (facts.held ? 1 : 0);
  const counts = { waiting, attention };
  if (attention)
    return { kind: 'attention', label: 'Needs you', tone: 'danger', icon: 'alert', ...counts };
  if (!facts.online)
    return {
      kind: 'offline',
      label: waiting ? 'Offline · ' + waiting + ' waiting' : 'Offline',
      tone: 'neutral',
      icon: 'offline',
      ...counts,
    };
  if (waiting)
    return {
      kind: 'waiting',
      label: waiting + ' waiting',
      tone: 'warning',
      icon: 'clock',
      ...counts,
    };
  return { kind: 'saved', label: 'Saved', tone: 'neutral', icon: 'check', ...counts };
}

/** One sentence under the drawer's title, saying where things stand. */
export function syncSummary(state: SyncState): string {
  const { waiting, attention } = state;
  if (state.kind === 'attention')
    return (
      attention +
      people(attention, ' change needs', ' changes need') +
      ' you' +
      (waiting ? ', and ' + waiting + people(waiting, ' is', ' are') + ' waiting to be sent.' : '.')
    );
  if (state.kind === 'offline')
    return waiting
      ? 'You are offline. ' +
          waiting +
          people(waiting, ' dose action is', ' dose actions are') +
          ' saved on this device and will be sent when you are back online.'
      : 'You are offline. What you see is the last copy from the server; nothing is waiting to be sent.';
  if (state.kind === 'waiting')
    return (
      waiting +
      people(waiting, ' dose action is', ' dose actions are') +
      ' waiting to be sent. This happens by itself; you can also send now.'
    );
  return 'Everything is saved.';
}

type Named = { id: string };
export type SyncRecords = {
  tasks: readonly (Named & { title: string })[];
  medications: readonly (Named & { name: string })[];
  doseLogs: readonly (Named & { medicationName: string })[];
};

const quoted = (text: string) => '“' + (text.length > 80 ? text.slice(0, 79) + '…' : text) + '”';
const titled = (kind: string, name: string | undefined) =>
  name ? kind + ' ' + quoted(name) : kind;
const text = (body: unknown, key: string): string | undefined => {
  if (typeof body !== 'object' || body === null) return undefined;
  const value = (body as Record<string, unknown>)[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
};

/** What a handover action is called when it is the thing waiting. */
const taskActions: Record<string, string> = {
  checklist: 'Checklist of the handover',
  accept: 'Accepting the handover',
  decline: 'Declining the handover',
  complete: 'Completing the handover',
  cancel: 'Cancelling the handover',
  assign: 'Assigning the handover',
  unassign: 'Unassigning the handover',
  notes: 'A note on the handover',
  outcome: 'Correcting the outcome of the handover',
};
const doseActions: Record<string, string> = {
  ack: 'Recording a dose of',
  claim: 'Taking on a dose of',
  release: 'Handing back a dose of',
  correct: 'Correcting a dose of',
  correction: 'Correcting a dose of',
};

/**
 * Names a change from the request it would send, using the records on screen for the title.
 * It never shows the request itself; where the kind of change is not known it says "A change".
 */
export function describeChange(
  command: { path: string; method: string; body?: unknown },
  records: SyncRecords,
): string {
  const parts = command.path.split('?')[0]?.split('/').filter(Boolean) ?? [];
  // `/groups/{id}/{collection}`: something new in a circle.
  if (parts[0] === 'groups' && parts.length === 3) {
    if (parts[2] === 'tasks') return titled('A new handover', text(command.body, 'title'));
    if (parts[2] === 'medications') return titled('A new medicine', text(command.body, 'name'));
    if (parts[2] === 'emergency-notes') return 'A note on the timeline';
    return 'A change to the care circle';
  }
  if (parts[0] === 'groups' && parts.length === 2) return 'A change to the care circle';
  const [kind, id, action] = parts;
  if (kind === 'tasks' && id) {
    const title = records.tasks.find((t) => t.id === id)?.title;
    const what = action
      ? (taskActions[action] ?? 'A change to the handover')
      : command.method === 'DELETE'
        ? 'Removing the handover'
        : 'Edits to the handover';
    return titled(what, title);
  }
  if (kind === 'medication-logs' && id) {
    const medicine = records.doseLogs.find((d) => d.id === id)?.medicationName;
    const what = (action && doseActions[action]) ?? 'A change to a dose of';
    const status = action === 'ack' ? text(command.body, 'status') : undefined;
    return (
      (medicine ? what + ' ' + medicine : what.replace(/ of$/, '')) +
      (status === 'TAKEN' ? ' as taken' : status === 'SKIPPED' ? ' as skipped' : '')
    );
  }
  if (kind === 'medications' && id) {
    const name = records.medications.find((m) => m.id === id)?.name;
    return titled(
      action === 'stop'
        ? 'Stopping the medicine'
        : action
          ? 'A change to the medicine'
          : 'Edits to the medicine',
      name,
    );
  }
  if (kind === 'documents') return 'A change to a document';
  if (kind === 'notifications') return 'Marking notifications as read';
  return 'A change';
}

/** "Metformin: Taken" for an offline dose action; "A dose: Skipped" when the dose is not on screen. */
export function queuedTitle(
  q: Pick<QueuedDose, 'doseId' | 'body'>,
  doseLogs: SyncRecords['doseLogs'],
): string {
  const medicine = doseLogs.find((d) => d.id === q.doseId)?.medicationName;
  return (medicine ?? 'A dose') + ': ' + (q.body.status === 'TAKEN' ? 'Taken' : 'Skipped');
}

export function queuedPill(q: Pick<QueuedDose, 'state'>): { label: string; tone: SyncTone } {
  return q.state === 'NEEDS_REVIEW'
    ? { label: 'Needs you', tone: 'danger' }
    : { label: 'Waiting to send', tone: 'warning' };
}

/** Why the workspace is paused while a change is held; shown where the page would be. */
export const HELD_TITLE = 'One change was not confirmed';
export const HELD_EXPLANATION =
  'The answer from the server did not arrive, so it is not known whether the change was saved. ' +
  'Try again: the same change is sent, so nothing is done twice.';
export const REFUSED_EXPLANATION =
  'The server did not accept this change, so it will not be sent again. ' +
  'Discard it, check the record, and make the change again if it is still needed.';
/** What discarding does and does not do, for the question asked first. */
export const DISCARD_HELD =
  'This removes the change from this device only. If the server already saved it, it stays ' +
  'saved, so check the record afterwards.';
export const DISCARD_QUEUED =
  'It has not been sent. If the dose really was taken or skipped, record it again afterwards.';
