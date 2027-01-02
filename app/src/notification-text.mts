// How a notification reads in the inbox, where opening it leads, and how the unread count is
// shown. Pure functions so the wording and the routing can be tested without a browser.

/** The parts of a notification these rules use (a subset of the API's Notification). */
export type NotificationView = {
  id: string;
  type: string;
  state: string;
  sourceType?: string;
  sourceId?: string;
  sourceTitle?: string;
  actorName?: string;
  subjectId?: string;
  subjectName?: string;
};

/** Headings for notifications with nobody to name: reminders, alerts and older records. */
export const notificationLabels: Record<string, string> = {
  DOSE_MISSED_ALERT: 'Dose unconfirmed at deadline',
  DOSE_REMINDER: 'Scheduled dose awaiting confirmation',
  TASK_SLA_ESCALATED: 'Handover awaiting acceptance',
  TASK_REMINDER_24H: 'Handover reminder: 24-hour window',
  TASK_REMINDER_2H: 'Handover reminder: two-hour window',
  TASK_OVERDUE: 'Handover overdue',
  TASK_CREATED: 'New handover',
  TASK_ASSIGNED: 'Handover assigned',
  TASK_UNASSIGNED: 'Handover returned to unassigned',
  TASK_ACCEPTED: 'Handover accepted',
  TASK_DECLINED: 'Handover declined',
  TASK_NOTE_ADDED: 'New note on a handover',
  TASK_COMPLETED: 'Handover completed',
  TASK_CORRECTED: 'Handover outcome corrected',
  TASK_CANCELLED: 'Handover cancelled',
  TASK_RESCHEDULED: 'Handover time changed',
  JOIN_REQUEST: 'Request to join this care circle',
};

const label = (type: string) => notificationLabels[type] ?? type.replaceAll('_', ' ');

/** What the actor did, as the words between their name and the handover's title. */
const actions: Record<string, string> = {
  TASK_ACCEPTED: 'accepted',
  TASK_DECLINED: 'declined',
  TASK_NOTE_ADDED: 'added a note to',
  TASK_COMPLETED: 'completed',
  TASK_CORRECTED: 'corrected the outcome of',
  TASK_CANCELLED: 'cancelled',
  TASK_RESCHEDULED: 'changed the time of',
};

/**
 * The heading and optional second line of a notification. With a known actor it is a sentence
 * ("Asha assigned you “Cardiology appointment”"); without one it is the plain label, with the
 * handover's title on the second line. `me` is the signed-in account.
 */
export function notificationText(
  n: NotificationView,
  me: string,
): { title: string; detail?: string } {
  const who = n.actorName,
    what = n.sourceTitle ? '“' + n.sourceTitle + '”' : 'a handover';
  if (who && n.type === 'JOIN_REQUEST') return { title: who + ' asked to join this care circle' };
  if (!who || !n.type.startsWith('TASK_') || !(n.type in notificationLabels))
    return { title: label(n.type), ...(n.sourceTitle ? { detail: n.sourceTitle } : {}) };
  const toSubject = n.subjectName && n.subjectId !== me ? ' to ' + n.subjectName : '';
  switch (n.type) {
    case 'TASK_CREATED':
      return {
        title: who + ' created ' + what + (toSubject ? ' and assigned it' + toSubject : ''),
      };
    case 'TASK_ASSIGNED':
      return {
        title:
          n.subjectId && n.subjectId === me
            ? who + ' assigned you ' + what
            : who + ' assigned ' + what + toSubject,
      };
    case 'TASK_UNASSIGNED':
      return {
        title: toSubject
          ? who + ' reassigned ' + what + toSubject
          : what + ' is unassigned again after a change by ' + who,
      };
    default:
      return actions[n.type]
        ? { title: who + ' ' + actions[n.type] + ' ' + what }
        : { title: label(n.type), ...(n.sourceTitle ? { detail: n.sourceTitle } : {}) };
  }
}

export type NotificationTarget = {
  tab: 'Handovers' | 'Medications' | 'Team';
  /** The handover to bring into view, when the notification names one. */
  taskId?: string;
  /** The words on the button that opens it. */
  action: string;
};

/** Where opening a notification leads, or null when there is nowhere to go. */
export function notificationTarget(n: NotificationView): NotificationTarget | null {
  const kind =
    n.sourceType ??
    (n.type === 'JOIN_REQUEST'
      ? 'JOIN_REQUEST'
      : n.type.startsWith('TASK_')
        ? 'TASK'
        : n.type.startsWith('DOSE_')
          ? 'DOSE'
          : '');
  if (kind === 'TASK')
    return {
      tab: 'Handovers',
      ...(n.sourceId ? { taskId: n.sourceId } : {}),
      action: n.sourceId ? 'Open handover' : 'Open handovers',
    };
  if (kind === 'DOSE') return { tab: 'Medications', action: 'Open medications' };
  if (kind === 'JOIN_REQUEST') return { tab: 'Team', action: 'Review in Team' };
  return null;
}

/** The first letter shown in the notification's avatar, or '' when nobody is named. */
export const notificationInitial = (n: NotificationView) =>
  (n.actorName ?? '').trim().slice(0, 1).toUpperCase();

/** The navigation badge: nothing at zero, the number up to nine, then "9+". */
export function unreadBadge(count: number): string {
  if (!Number.isFinite(count) || count < 1) return '';
  return count > 9 ? '9+' : String(Math.floor(count));
}

/** What a screen reader hears for the badge. */
export const unreadLabel = (count: number) =>
  count === 1 ? '1 unread notification' : unreadBadge(count) + ' unread notifications';

export type NotificationGroup<T extends NotificationView> = { head: T; earlier: T[] };

/**
 * Notifications about the same handover collapse into one entry: the first one in the list
 * leads and the others follow as "earlier updates". Everything else stays on its own, and the
 * list order is kept.
 */
export function groupNotifications<T extends NotificationView>(
  items: readonly T[],
): NotificationGroup<T>[] {
  const groups: NotificationGroup<T>[] = [],
    byHandover = new Map<string, NotificationGroup<T>>();
  for (const n of items) {
    const key = n.sourceType === 'TASK' && n.sourceId ? n.sourceId : '';
    const existing = key ? byHandover.get(key) : undefined;
    if (existing) {
      existing.earlier.push(n);
      continue;
    }
    const group = { head: n, earlier: [] as T[] };
    if (key) byHandover.set(key, group);
    groups.push(group);
  }
  return groups;
}

/** "just now", "5 minutes ago", "3 hours ago", "yesterday", "4 days ago"; '' after a week. */
export function timeAgo(iso: string, now = Date.now()): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '';
  const minutes = Math.floor(Math.max(0, now - at) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return minutes === 1 ? '1 minute ago' : minutes + ' minutes ago';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? '1 hour ago' : hours + ' hours ago';
  const days = Math.floor(hours / 24);
  if (days === 1) return 'yesterday';
  return days < 7 ? days + ' days ago' : '';
}
