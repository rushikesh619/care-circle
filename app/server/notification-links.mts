// Where the links in a notification email lead (owner decision, 27 December 2026): the page the
// notification is about, by the page addresses of the screen (app/src/route-rules.mts). An
// address holds the care circle's id, a page name and, for a handover, its id: never a name, a
// title or any other care content, so the email still says nothing about a person's care.
// Opening a link shows a page to whoever is signed in and may read it; it grants nothing.
//
// Pure, and kept in step with the screen by a test that reads every address written here with
// the screen's own parser (tests/notification-email.test.mjs).
import { idText } from './domain-types.mts';
import type { Id } from './http-types.mts';

/** What a notification is about, as far as a link can say it. */
export type LinkKind = 'handover' | 'medications' | 'team' | 'inbox';
export type NotificationLink = {
  kind: LinkKind;
  /** The part of the address after the origin, starting with "#". */
  fragment: string;
  /** The words of the link. */
  words: string;
};

const recordId = /^[0-9a-f]{24}$/;
const idOf = (value: Id | string | null | undefined): string => {
  const text = typeof value === 'string' ? value : value ? idText(value) : '';
  return recordId.test(text) ? text : '';
};

const linkWords: Record<LinkKind, string> = {
  handover: 'Open this handover',
  medications: 'Open Medications',
  team: 'Open Team',
  inbox: 'Open notifications',
};

/** The notifications page of a care circle; null when the circle's id is not one. */
export function inboxLink(groupId: Id | string | null | undefined): NotificationLink | null {
  const circle = idOf(groupId);
  return circle
    ? { kind: 'inbox', fragment: '#/c/' + circle + '/notifications', words: linkWords.inbox }
    : null;
}

/**
 * The page a notification is about: a handover on its own, Medications for a dose, Team for a
 * request to join; anything else opens the notifications page. Null when the circle's id is
 * not one (the email then carries no link for that line).
 */
export function notificationLink(n: {
  type: string;
  groupId?: Id | string | null;
  sourceId?: Id | string | null;
}): NotificationLink | null {
  const circle = idOf(n.groupId);
  if (!circle) return null;
  const page = (kind: LinkKind, rest: string): NotificationLink => ({
    kind,
    fragment: '#/c/' + circle + '/' + rest,
    words: linkWords[kind],
  });
  if (n.type.startsWith('TASK_')) {
    const handover = idOf(n.sourceId);
    if (handover) return page('handover', 'handovers/' + handover);
    // Without a usable id the list of handovers is the nearest page.
    return { ...page('handover', 'handovers'), words: 'Open Handovers' };
  }
  if (n.type.startsWith('DOSE_')) return page('medications', 'medications');
  if (n.type === 'JOIN_REQUEST') return page('team', 'team');
  return inboxLink(circle);
}
