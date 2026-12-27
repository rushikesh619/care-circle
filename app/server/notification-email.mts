// Email delivery for in-app notifications (dose reminders and alerts, handover reminders,
// escalations and assignment changes). Opt-in per user, at most one digest email per user per
// pass, only for notifications the inbox would still show, and never with names or health
// details: the email says what kind of event happened and links each line to the page it is
// about (notification-links.mts; the links hold ids and page names only).
//
// Delivery states on a notification: PENDING (created) -> SENDING (claimed by one pass) ->
// SENT | FAILED; or SKIPPED (not opted in, read already, no longer current, not deliverable)
// or EXPIRED (older than the delivery window). A claim that outlives CLAIM_STALE_MS becomes
// UNKNOWN rather than being retried, so a crash can never cause a duplicate email.
import { randomUUID } from 'node:crypto';
import { syntheticOnly, realFlow } from './app-env.mts';
import type { Database } from './db.mts';
import type { Id } from './http-types.mts';
import { idText, isRecord } from './domain-types.mts';
import {
  EmailDeliveryError,
  budgetDay,
  emailEvent,
  type EmailMessage,
  type Mailer,
} from './email.mts';
import {
  SYNTHETIC_IDENTIFIER,
  isMailbox,
  policyAllows,
  type IdentifierPolicy,
} from './pilot-identifiers.mts';
import { notificationVisible } from './notification-visibility.mts';
import { inboxLink, notificationLink } from './notification-links.mts';

export const EMAIL_WINDOW_MS = 3 * 3600000;
export const CLAIM_STALE_MS = 15 * 60000;
export const MAX_ATTEMPTS = 3;
const MAX_USERS_PER_PASS = 200;
const MAX_ITEMS_PER_USER = 50;
/** Lines one email lists; whatever is beyond them is counted in one closing line. */
export const MAX_DIGEST_LINES = 20;

export const emailScopes = ['ALL', 'HIGH_PRIORITY'] as const;
export type EmailScope = (typeof emailScopes)[number];
export type NotificationPreferences = { emailEnabled: boolean; emailScope: EmailScope };
export const defaultPreferences: NotificationPreferences = Object.freeze({
  emailEnabled: false,
  emailScope: 'ALL',
});

/** Stored preferences, tolerating absent or malformed values (treated as opted out). */
export function readPreferences(raw: unknown): NotificationPreferences {
  if (!isRecord(raw) || typeof raw.emailEnabled !== 'boolean') return { ...defaultPreferences };
  const scope = emailScopes.find((s) => s === raw.emailScope) ?? 'ALL';
  return { emailEnabled: raw.emailEnabled, emailScope: scope };
}

export const wantsEmail = (p: NotificationPreferences, priority: string) =>
  p.emailEnabled && (p.emailScope === 'ALL' || priority === 'HIGH');

/**
 * Whether email can reach this account at all: a verified, deliverable address that is invited
 * (synthetic flow) or simply registered (real flow). Fictional @example.test identities are
 * never emailed.
 */
export function emailReachable(
  user: { emailNormalized?: string; emailVerifiedAt?: Date | null; disabledAt?: Date | null },
  policy: IdentifierPolicy,
  real: boolean = realFlow(),
): user is { emailNormalized: string; emailVerifiedAt: Date } {
  const address = user.emailNormalized ?? '';
  return (
    user.emailVerifiedAt instanceof Date &&
    !user.disabledAt &&
    isMailbox(address) &&
    !SYNTHETIC_IDENTIFIER.test(address) &&
    (real || policyAllows(policy, address))
  );
}

/**
 * Daily sends notification email may use. A quarter of the shared budget (at least one send)
 * is kept for verification and password reset codes so alerts never lock people out.
 */
export const notificationBudgetCap = (dailyLimit: number) =>
  Math.max(0, dailyLimit - Math.max(1, Math.ceil(dailyLimit / 4)));

export const notificationEmailLabels: Record<string, string> = {
  DOSE_REMINDER: 'Scheduled dose awaiting confirmation',
  DOSE_MISSED_ALERT: 'Dose unconfirmed at deadline',
  TASK_SLA_ESCALATED: 'Handover awaiting acceptance',
  TASK_REMINDER_24H: 'Handover reminder: 24-hour window',
  TASK_REMINDER_2H: 'Handover reminder: two-hour window',
  TASK_OVERDUE: 'Handover overdue',
  TASK_UNASSIGNED: 'Handover returned to unassigned',
  TASK_CREATED: 'New handover',
  TASK_ASSIGNED: 'Handover assigned',
  TASK_ACCEPTED: 'Handover accepted',
  TASK_DECLINED: 'Handover declined',
  TASK_NOTE_ADDED: 'New note on a handover',
  TASK_COMPLETED: 'Handover completed',
  TASK_CORRECTED: 'Handover outcome corrected',
  TASK_CANCELLED: 'Handover cancelled',
  TASK_RESCHEDULED: 'Handover time changed',
  JOIN_REQUEST: 'Request to join a care circle',
};
const label = (type: string) =>
  notificationEmailLabels[type] ??
  (type.charAt(0) + type.slice(1).toLowerCase().replaceAll('_', ' ')).slice(0, 80);

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch,
  );

/** What the digest needs of a notification: its kind, and the ids its link is made of. */
export type DigestItem = {
  type: string;
  priority: string;
  groupId?: Id | string;
  sourceId?: Id | string;
};

/**
 * One digest email for a user's new notifications. Contains no names or health details. Each
 * line links to the page it is about (a handover on its own, Medications, Team), and the email
 * closes with a link to the notifications page; without an app origin there are no links.
 */
export function notificationDigest(
  to: string,
  items: readonly DigestItem[],
  appOrigin: string | null,
): EmailMessage {
  if (!items.length) throw new Error('A digest needs at least one notification.');
  const high = items.filter((i) => i.priority === 'HIGH').length;
  const subject =
    (high ? 'Action needed: ' : '') +
    (items.length === 1 ? label(items[0].type) : items.length + ' new Ovi notifications');
  const origin = appOrigin ? appOrigin.replace(/\/+$/, '') + '/' : null;
  // The same kind of event about the same page is listed once with a count, high priority first.
  type Row = { text: string; high: boolean; n: number; url: string | null; words: string };
  const counts = new Map<string, Row>();
  for (const i of items) {
    const link = origin ? notificationLink(i) : null;
    const key = i.type + ':' + i.priority + ':' + (link?.fragment ?? '');
    const row = counts.get(key) ?? {
      text: label(i.type),
      high: i.priority === 'HIGH',
      n: 0,
      url: link && origin ? origin + link.fragment : null,
      words: link?.words ?? '',
    };
    row.n++;
    counts.set(key, row);
  }
  const sorted = [...counts.values()].sort((a, b) => Number(b.high) - Number(a.high)),
    rows = sorted.slice(0, MAX_DIGEST_LINES),
    more = sorted.slice(MAX_DIGEST_LINES).reduce((sum, r) => sum + r.n, 0);
  const line = (r: Row) =>
    (r.high ? 'High priority: ' : '') + r.text + (r.n > 1 ? ' (' + r.n + ')' : '');
  const moreLine = more ? 'And ' + more + ' more in your notification inbox.' : '';
  // The notifications page, in the circle of the first line that names one.
  const inbox = origin ? inboxLink(items.find((i) => inboxLink(i.groupId))?.groupId) : null;
  const all = origin ? origin + (inbox?.fragment ?? '') : null;
  const open = all
    ? 'See all notifications in Ovi: ' + all
    : 'Open Ovi to see details in your notification inbox.';
  const settings =
    'You receive these emails because you turned on email notifications in Ovi. ' +
    'To stop them, open Account in Ovi and turn email notifications off.';
  const notice =
    (realFlow()
      ? 'Ovi is a care coordination tool. It is not an emergency or '
      : 'Ovi is a coordination tool using synthetic pilot data. It is not an emergency or ') +
    'medical service and does not guarantee reminder delivery.';
  const text = [
    'You have new notifications in your Ovi inbox:',
    '',
    ...rows.flatMap((r) => ['- ' + line(r), ...(r.url ? ['  ' + r.words + ': ' + r.url] : [])]),
    ...(moreLine ? [moreLine] : []),
    '',
    open,
    '',
    settings,
    notice,
  ].join('\n');
  const html =
    '<!doctype html><html><body style="font-family:system-ui,sans-serif;color:#1f2933">' +
    '<p>You have new notifications in your Ovi inbox:</p><ul>' +
    rows
      .map(
        (r) =>
          '<li>' +
          (r.high ? '<strong>' : '') +
          escapeHtml(line(r)) +
          (r.high ? '</strong>' : '') +
          (r.url ? ' <a href="' + escapeHtml(r.url) + '">' + escapeHtml(r.words) + '</a>' : '') +
          '</li>',
      )
      .join('') +
    '</ul>' +
    (moreLine ? '<p>' + escapeHtml(moreLine) + '</p>' : '') +
    '<p>' +
    (all
      ? '<a href="' + escapeHtml(all) + '">See all notifications</a> in Ovi.'
      : escapeHtml(open)) +
    '</p><p style="color:#52606d;font-size:13px">' +
    escapeHtml(settings) +
    '</p><p style="color:#52606d;font-size:13px">' +
    escapeHtml(notice) +
    '</p></body></html>';
  return { to, subject, text, html };
}

type BudgetCounter = { _id: string; count: number; expiresAt: Date };
/**
 * Takes one send from the shared daily email counter only while it is below `cap`, so
 * notification email stops early and leaves the remainder for identity codes.
 */
export async function reserveNotificationBudget(db: Database, cap: number, now = new Date()) {
  if (cap < 1) return false;
  const day = budgetDay(now);
  const counters = db.collection<BudgetCounter>('auth_attempts');
  try {
    const counter = await counters.findOneAndUpdate(
      { _id: 'email-budget:' + day, count: { $lt: cap } },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(Date.parse(day) + 2 * 86400000) } },
      { upsert: true, returnDocument: 'after' },
    );
    return !!counter && counter.count <= cap;
  } catch (error) {
    // The counter exists but is at or above the cap: the upsert collides with it.
    if (isRecord(error) && error.code === 11000) return false;
    throw error;
  }
}

type DeliveryRow = {
  _id: Id;
  userId: Id;
  groupId: Id;
  sourceId: Id;
  type: string;
  priority: string;
  state: string;
  deliveryState: string;
  deliveryAttempts?: number;
  deliveryClaim?: string;
  deliveryClaimedAt?: Date;
  scheduleVersion?: number;
  assignmentVersion?: number;
  createdAt: Date;
};
type UserRow = {
  _id: Id;
  emailNormalized?: string;
  emailVerifiedAt?: Date | null;
  disabledAt?: Date | null;
  notificationPreferences?: unknown;
};
type MembershipRow = { groupId: Id; userId: Id; role: string; removedAt?: Date | null };
type GroupRow = { _id: Id; status: string; synthetic: boolean; consentId: Id };

export type DeliveryLog = (event: string) => void;
export type DeliveryResult = {
  sent: number;
  skipped: number;
  deferred: number;
  failed: number;
  expired: number;
};

export async function deliverNotificationEmails(deps: {
  db: Database;
  mailer: Mailer;
  appOrigin: string | null;
  dailyLimit: number;
  policy: IdentifierPolicy;
  now?: Date;
  groupId?: Id;
  log?: DeliveryLog;
}): Promise<DeliveryResult> {
  const { db, mailer } = deps,
    now = deps.now ?? new Date(),
    log = deps.log ?? ((event: string) => emailEvent('notification', event)),
    scope = deps.groupId ? { groupId: deps.groupId } : {},
    notifications = db.collection<DeliveryRow>('notifications'),
    result: DeliveryResult = { sent: 0, skipped: 0, deferred: 0, failed: 0, expired: 0 };
  const settle = async (ids: Id[], state: string, extra: Record<string, unknown> = {}) => {
    if (!ids.length) return 0;
    const r = await notifications.updateMany(
      { _id: { $in: ids }, deliveryState: { $in: ['PENDING', 'SENDING'] } },
      { $set: { deliveryState: state, deliveryUpdatedAt: now, ...extra } },
    );
    return r.modifiedCount;
  };

  // Housekeeping: old pending items are not worth emailing; abandoned claims are never retried.
  result.expired += (
    await notifications.updateMany(
      { ...scope, deliveryState: 'PENDING', createdAt: { $lt: new Date(+now - EMAIL_WINDOW_MS) } },
      { $set: { deliveryState: 'EXPIRED', deliveryUpdatedAt: now } },
    )
  ).modifiedCount;
  await notifications.updateMany(
    {
      ...scope,
      deliveryState: 'SENDING',
      deliveryClaimedAt: { $lt: new Date(+now - CLAIM_STALE_MS) },
    },
    { $set: { deliveryState: 'UNKNOWN', deliveryUpdatedAt: now } },
  );

  const userIds = await notifications.distinct('userId', {
    ...scope,
    deliveryState: 'PENDING',
    createdAt: { $gte: new Date(+now - EMAIL_WINDOW_MS) },
  });
  const cap = notificationBudgetCap(deps.dailyLimit);
  let budgetLeft = true;
  for (const userId of userIds.slice(0, MAX_USERS_PER_PASS)) {
    const pending = await notifications
      .find({
        ...scope,
        userId,
        deliveryState: 'PENDING',
        createdAt: { $gte: new Date(+now - EMAIL_WINDOW_MS) },
      })
      .sort({ createdAt: 1, _id: 1 })
      .limit(MAX_ITEMS_PER_USER)
      .toArray();
    if (!pending.length) continue;
    const user = await db.collection<UserRow>('users').findOne(
      { _id: userId, ...syntheticOnly() },
      {
        projection: {
          emailNormalized: 1,
          emailVerifiedAt: 1,
          disabledAt: 1,
          notificationPreferences: 1,
        },
      },
    );
    const prefs = readPreferences(user?.notificationPreferences);
    if (!user || !prefs.emailEnabled || !emailReachable(user, deps.policy)) {
      result.skipped += await settle(
        pending.map((n) => n._id),
        'SKIPPED',
        { deliveryReason: !user || !prefs.emailEnabled ? 'NOT_OPTED_IN' : 'NOT_DELIVERABLE' },
      );
      continue;
    }
    // Same checks as the inbox: read items, other scope or no longer current are not emailed.
    const eligible: DeliveryRow[] = [],
      notCurrent: Id[] = [],
      unwanted: Id[] = [];
    const roles = new Map<string, string | null>();
    for (const n of pending) {
      if (n.state !== 'UNREAD' || !wantsEmail(prefs, n.priority)) {
        unwanted.push(n._id);
        continue;
      }
      const key = idText(n.groupId);
      if (!roles.has(key)) roles.set(key, await activeRole(db, n.groupId, userId));
      const role = roles.get(key);
      if (role && (await notificationVisible(db, n, { userId, role }))) eligible.push(n);
      else notCurrent.push(n._id);
    }
    result.skipped += await settle(unwanted, 'SKIPPED', { deliveryReason: 'NOT_WANTED' });
    result.skipped += await settle(notCurrent, 'SKIPPED', { deliveryReason: 'NOT_CURRENT' });
    if (!eligible.length) continue;
    if (!budgetLeft) {
      result.deferred += eligible.length;
      continue;
    }

    // Claim atomically: only rows still PENDING are taken, so concurrent passes cannot overlap.
    const claim = randomUUID();
    await notifications.updateMany(
      { _id: { $in: eligible.map((n) => n._id) }, deliveryState: 'PENDING' },
      { $set: { deliveryState: 'SENDING', deliveryClaim: claim, deliveryClaimedAt: now } },
    );
    const claimed = await notifications
      .find({ deliveryClaim: claim, deliveryState: 'SENDING' })
      .project<{
        _id: Id;
        type: string;
        priority: string;
        groupId: Id;
        sourceId: Id;
        deliveryAttempts?: number;
      }>({
        type: 1,
        priority: 1,
        // The ids each line's link is made of (notification-links.mts).
        groupId: 1,
        sourceId: 1,
        deliveryAttempts: 1,
      })
      .toArray();
    if (!claimed.length) continue;
    const ids = claimed.map((n) => n._id);
    if (!(await reserveNotificationBudget(db, cap, now))) {
      budgetLeft = false;
      log('DAILY_BUDGET_RESERVED_FOR_ACCOUNT_CODES');
      await notifications.updateMany(
        { _id: { $in: ids }, deliveryClaim: claim },
        {
          $set: { deliveryState: 'PENDING' },
          $unset: { deliveryClaim: '', deliveryClaimedAt: '' },
        },
      );
      result.deferred += ids.length;
      continue;
    }
    try {
      await mailer.send(notificationDigest(user.emailNormalized, claimed, deps.appOrigin));
      result.sent += await settle(ids, 'SENT', { deliveredAt: now });
    } catch (error) {
      const retryable = error instanceof EmailDeliveryError && error.code !== 'PROVIDER_REJECTED';
      const attempts = Math.max(...claimed.map((n) => n.deliveryAttempts ?? 0)) + 1;
      if (retryable && attempts < MAX_ATTEMPTS) {
        await notifications.updateMany(
          { _id: { $in: ids }, deliveryClaim: claim },
          {
            $set: { deliveryState: 'PENDING', deliveryAttempts: attempts },
            $unset: { deliveryClaim: '', deliveryClaimedAt: '' },
          },
        );
        result.deferred += ids.length;
      } else {
        result.failed += await settle(ids, 'FAILED', {
          deliveryAttempts: attempts,
          deliveryReason: error instanceof EmailDeliveryError ? error.code : 'UNEXPECTED_FAILURE',
        });
      }
      log(error instanceof EmailDeliveryError ? error.message : 'UNEXPECTED_FAILURE');
    }
  }
  return result;
}

/** The member's role when membership, group and consent are all active; otherwise null. */
async function activeRole(db: Database, groupId: Id, userId: Id): Promise<string | null> {
  const member = await db
    .collection<MembershipRow>('group_memberships')
    .findOne({ groupId, userId, removedAt: null });
  if (!member) return null;
  const group = await db
    .collection<GroupRow>('care_groups')
    .findOne({ _id: groupId, status: 'ACTIVE', ...syntheticOnly() });
  if (!group) return null;
  const consent = await db
    .collection('consent_records')
    .findOne({ _id: group.consentId, groupId, withdrawnAt: null });
  return consent ? member.role : null;
}
