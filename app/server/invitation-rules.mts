// Rules for invitations to a care circle (UI/UX step 16, REST 2.23.0). Pure: no database and no
// keys, so every rule here is unit-tested. groups.mts applies them inside its transactions.
//
// Two kinds of invitation:
// - a code to share: no email address is known. Anyone holding the code can ask to join, and an
//   administrator approves or rejects each request, whatever the code's number of uses;
// - an invitation by email: bound to one address. Only an account verified with that address can
//   use it, and it joins at once, because the administrator already chose the person.
//
// A circle has one care receiver. That place is taken by a member with the role, by a pending
// invitation for the role, or by the creator who said "I am the person receiving care".
import { sameId, type EntityId } from './domain-types.mts';
import { ensure } from './rules.mts';

const recipient = 'CARE_RECIPIENT';

/** Most addresses one request may invite; each becomes an invitation of its own. */
export const MAX_INVITE_ADDRESSES = 10;
/** Pending invitations a circle may hold at a time. */
export const MAX_PENDING_INVITES = 20;
/** Addresses one administrator, and one circle, may invite by email in a UTC day. */
export const DAILY_INVITE_ADDRESSES = 40;

export type InvitationRequest = {
  role: string;
  maxUses: number;
  /** One address, as the request field of earlier contract versions. */
  intendedIdentifier?: unknown;
  /** One or more addresses; each gets its own invitation and its own email. */
  emails?: unknown;
};
export type InvitationPlan = {
  role: string;
  /** Uses of a shared code. An invitation by email is always for one person. */
  maxUses: number;
  /** Addresses as typed; the caller normalizes them and applies the account address policy. */
  addresses: string[];
};

/**
 * What a create request asks for, or a 422 when its parts disagree. An address makes the
 * invitation personal, so it cannot be combined with several uses; a care receiver is one
 * person, so that role takes one use and at most one address.
 */
export function invitationPlan(request: InvitationRequest): InvitationPlan {
  const { role, maxUses, intendedIdentifier, emails } = request;
  ensure(intendedIdentifier === undefined || emails === undefined, 422, 'VALIDATION_FAILED');
  const listed: unknown[] =
    emails === undefined
      ? intendedIdentifier === undefined
        ? []
        : [intendedIdentifier]
      : Array.isArray(emails)
        ? emails
        : [null];
  ensure(
    listed.every((x): x is string => typeof x === 'string') &&
      listed.length <= MAX_INVITE_ADDRESSES &&
      (emails === undefined || listed.length > 0),
    422,
    'VALIDATION_FAILED',
  );
  ensure(Number.isInteger(maxUses) && maxUses >= 1 && maxUses <= 10, 422, 'VALIDATION_FAILED');
  if (listed.length) ensure(maxUses === 1, 422, 'VALIDATION_FAILED');
  if (role === recipient) ensure(maxUses === 1 && listed.length <= 1, 422, 'VALIDATION_FAILED');
  return { role, maxUses, addresses: listed };
}

/** Refuses a list that names the same normalized address twice. */
export function distinctAddresses(normalized: readonly string[]): string[] {
  ensure(new Set(normalized).size === normalized.length, 422, 'VALIDATION_FAILED');
  return [...normalized];
}

/** Whether the room left under the circle's pending-invitation limit takes `adding` more. */
export const pendingRoom = (pending: number, adding: number): boolean =>
  pending + adding <= MAX_PENDING_INVITES;

/**
 * Whether using the invitation joins the circle at once. It does when the invitation is bound
 * to an email address; a shared code always becomes a request an administrator answers.
 */
export const joinsDirectly = (invite: { intendedIdentifierHash?: unknown }): boolean =>
  typeof invite.intendedIdentifierHash === 'string';

type Member = { userId: EntityId; role: string; removedAt?: Date | null };
export type CareReceiverFacts = {
  /** The circle's memberships; removed ones are ignored. */
  members: readonly Member[];
  /** Pending, unexpired invitations for the care receiver role, other than one being used. */
  pendingInvites: number;
  /** The circle's consent record: in what capacity it was created, and by whom. */
  consent: { authorityType?: unknown; recordedBy?: EntityId | null } | null;
};
export type CareReceiverTaken = 'MEMBER' | 'INVITED' | 'CREATOR';

/**
 * Why the circle cannot take a care receiver now, or null when it can. `changing` is the member
 * whose role is being set, who does not stand in their own way.
 *
 * A creator who chose "I am the person receiving care" is recorded as the administrator with
 * consent authority SELF. While that person is a member the circle already has its care
 * receiver; once they have left, the place is open again.
 */
export function careReceiverTaken(
  facts: CareReceiverFacts,
  changing?: EntityId | null,
): CareReceiverTaken | null {
  const active = facts.members.filter((m) => !m.removedAt);
  if (active.some((m) => m.role === recipient && !sameId(m.userId, changing))) return 'MEMBER';
  const consent = facts.consent,
    creator = consent?.recordedBy ?? null;
  if (
    consent?.authorityType === 'SELF' &&
    creator !== null &&
    active.some((m) => sameId(m.userId, creator))
  )
    return 'CREATOR';
  return facts.pendingInvites > 0 ? 'INVITED' : null;
}

/** 409 CARE_RECIPIENT_EXISTS unless the circle can take a care receiver. */
export function ensureCareReceiverOpen(facts: CareReceiverFacts, changing?: EntityId | null): void {
  ensure(careReceiverTaken(facts, changing) === null, 409, 'CARE_RECIPIENT_EXISTS');
}

/** What became of an invitation's email. Absent from an invitation that has no address. */
export type InvitationDelivery =
  | 'SENT'
  /** The server has no email provider configured. */
  | 'EMAIL_UNAVAILABLE'
  /** A fictional or not-invited address in the synthetic flow: never emailed. */
  | 'ADDRESS_NOT_EMAILED'
  /** The day's sending budget is used up. */
  | 'DAILY_LIMIT'
  /** The provider refused the message or could not be reached. */
  | 'SEND_FAILED';

/**
 * The address the link in an invitation email opens. The code travels in the fragment, which a
 * browser does not send to any server, so it reaches no access log on the way.
 */
export function invitationLink(appOrigin: string | null, token: string): string | null {
  if (!appOrigin || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  let origin: URL;
  try {
    origin = new URL(appOrigin);
  } catch {
    return null;
  }
  if (origin.protocol !== 'https:' && origin.hostname !== 'localhost') return null;
  return origin.origin + '/#invite=' + token;
}

const roleWords: Record<string, string> = {
  FAMILY_MEMBER: 'a family member',
  CAREGIVER: 'a caregiver',
  CARE_RECIPIENT: 'the person receiving care',
};
/** The role in the words an invitation uses, or '' for a role it does not know. */
export const invitedAs = (role: string): string => roleWords[role] ?? '';

/**
 * A name as it may appear in an email: one line, no control characters, at most `max`
 * characters. Names are typed by people, so nothing in one may start a new line or header.
 */
export function mailName(value: unknown, max = 80): string {
  if (typeof value !== 'string') return '';
  // Control and line-separator characters become spaces, then runs of spaces collapse.
  const line = Array.from(value, (ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return code < 32 || (code >= 127 && code < 160) || code === 0x2028 || code === 0x2029
      ? ' '
      : ch;
  })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return line.length > max ? line.slice(0, max - 1).trimEnd() + '…' : line;
}
