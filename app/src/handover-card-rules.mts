// What a handover card shows and offers: who may do what (the server enforces the same rules;
// these decide which controls appear), the one main action, the rest of the menu, checklist
// progress and how far away the scheduled time is.
import { whenProblem } from './date-limits.mts';

type TaskLike = {
  createdBy: string;
  assigneeId: string | null;
  assignmentStatus: string;
  executionStatus: string;
  checklist: readonly { isDone: boolean }[];
};
export type HandoverAction =
  | 'accept'
  | 'complete'
  | 'assign'
  | 'edit'
  | 'decline'
  | 'note'
  | 'cancel'
  | 'correct';

/** A handover that can still change: not completed, not cancelled. */
export const isOpen = (t: Pick<TaskLike, 'executionStatus'>): boolean =>
  !['COMPLETED', 'CANCELLED'].includes(t.executionStatus);

/** The actions `me` (with `role` in the circle) may take on a handover, in menu order. */
export function handoverActions(t: TaskLike, me: string, role: string): HandoverAction[] {
  const open = isOpen(t),
    manager = role === 'PRIMARY_ADMIN' || role === 'FAMILY_MEMBER',
    own = t.assigneeId === me && role !== 'CARE_RECIPIENT',
    pending = t.assignmentStatus === 'PENDING_ACCEPTANCE',
    accepted = t.assignmentStatus === 'ACCEPTED';
  const may: Record<HandoverAction, boolean> = {
    accept: own && open && pending,
    complete: own && open && accepted,
    note: own && open && accepted,
    assign: manager && open,
    edit: manager && open,
    decline: own && open && (pending || accepted),
    cancel: open && (role === 'PRIMARY_ADMIN' || (role === 'FAMILY_MEMBER' && t.createdBy === me)),
    correct: role === 'PRIMARY_ADMIN' && t.executionStatus === 'COMPLETED',
  };
  const order: HandoverAction[] = [
    'accept',
    'complete',
    'note',
    'assign',
    'edit',
    'decline',
    'correct',
    'cancel',
  ];
  return order.filter((action) => may[action]);
}

/**
 * The one action shown as the card's main button: accept what waits for me, complete what I
 * accepted, or give an unassigned handover to someone. Everything else goes in the menu.
 */
export function primaryAction(
  actions: readonly HandoverAction[],
  t: Pick<TaskLike, 'assigneeId'>,
): HandoverAction | null {
  if (actions.includes('accept')) return 'accept';
  if (actions.includes('complete')) return 'complete';
  if (actions.includes('assign') && !t.assigneeId) return 'assign';
  return null;
}

/** Button and menu wording. "Assign" reads "Reassign" once someone holds the handover. */
export function actionLabel(action: HandoverAction, t: Pick<TaskLike, 'assigneeId'>): string {
  const labels: Record<HandoverAction, string> = {
    accept: 'Accept',
    complete: 'Complete',
    note: 'Add note',
    assign: t.assigneeId ? 'Reassign' : 'Assign',
    edit: 'Edit',
    decline: 'Decline',
    correct: 'Correct outcome',
    cancel: 'Cancel task',
  };
  return labels[action];
}

/** Checklist progress: how many items are done, and the same in words. */
export function checklistProgress(checklist: readonly { isDone: boolean }[]): {
  done: number;
  total: number;
  text: string;
} {
  const total = checklist.length,
    done = checklist.filter((item) => item.isDone).length;
  return { done, total, text: total ? done + ' of ' + total + ' done' : '' };
}

const plural = (n: number, unit: string) => n + ' ' + unit + (n === 1 ? '' : 's');

/**
 * How far away a scheduled time is, in words: "in 3 hours", "in 2 days", "20 minutes ago".
 * Beyond a week either way the date alone says it better, so the answer is ''.
 */
export function timeUntil(iso: string, now = Date.now()): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '';
  const minutes = Math.floor(Math.abs(at - now) / 60000),
    ahead = at > now;
  if (minutes < 1) return 'now';
  const amount =
    minutes < 60
      ? plural(minutes, 'minute')
      : minutes < 1440
        ? plural(Math.floor(minutes / 60), 'hour')
        : minutes < 10080
          ? plural(Math.floor(minutes / 1440), 'day')
          : '';
  return amount ? (ahead ? 'in ' + amount : amount + ' ago') : '';
}

export const typeLabels: Record<string, string> = {
  APPOINTMENT: 'Appointment',
  ERRAND: 'Errand',
  LAB_TEST: 'Lab test',
};

type FormInput = {
  title: string;
  when: string;
  facility: string;
  doctor: string;
  address: string;
  map: string;
  /** The place has a pin on the map (the place picker put it there). */
  pinned?: boolean;
  checklist: string;
  /** The clock to check the time against, and the time the handover already had (if any). */
  now?: Date;
  keptWhen?: string;
};
export type FormErrors = Partial<
  Record<'title' | 'when' | 'facility' | 'map' | 'checklist', string>
>;

/** The checklist box as items: one per line, blank lines dropped. */
export const checklistLines = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

/** What is wrong with a handover form before it is sent; empty when nothing is. */
export function formErrors(input: FormInput): FormErrors {
  const errors: FormErrors = {};
  if (!input.title.trim()) errors.title = 'Give the handover a title.';
  if (!input.when) errors.when = 'Choose the date and time.';
  // A handover is planned: a new or changed time must not have passed. A time that was not
  // changed is left alone, so a handover that is already under way can still be corrected.
  else if (input.now) {
    const late = whenProblem('todayOrFuture', input.when, input.now, input.keptWhen);
    if (late) errors.when = late;
  }
  const extras = !!input.pinned || [input.doctor, input.address, input.map].some((v) => v.trim());
  // The API stores a location only with the place's name; without it the rest would be dropped.
  if (extras && !input.facility.trim())
    errors.facility = 'Add the name of the place to save its other details.';
  if (input.map.trim() && !/^https:\/\/\S+$/i.test(input.map.trim()))
    errors.map = 'A maps link starts with https:// and has no spaces.';
  const lines = checklistLines(input.checklist);
  if (lines.length > 100 || lines.some((line) => line.length > 200))
    errors.checklist = 'A checklist holds up to 100 items of up to 200 characters each.';
  return errors;
}
