// Rules for the Team page: how people, invitations and join requests are described, which
// actions a row offers, and what an invitation request carries. Pure, so every rule is
// unit-tested. The server decides who may do what and who joins; nothing here grants anything.
import type { AdminRedemption, ConsentSummary, Invite, InviteIssued, Member } from './api-types';
import { relationshipFields } from './relationship.mts';

export type Tone = 'neutral' | 'info' | 'progress' | 'success' | 'accepted' | 'warning' | 'danger';
export type Pill = { label: string; tone: Tone };

const admin = 'PRIMARY_ADMIN',
  family = 'FAMILY_MEMBER',
  caregiver = 'CAREGIVER',
  recipient = 'CARE_RECIPIENT';

export const roleLabels: Record<string, string> = {
  [admin]: 'Primary admin',
  [family]: 'Family member',
  [caregiver]: 'Caregiver',
  [recipient]: 'Care recipient',
};
export const roleLabel = (role: string): string => roleLabels[role] ?? 'Member';

/** What a role may do, in one line under its name where a role is chosen. */
export const roleHints: Record<string, string> = {
  [admin]: 'Invites and removes people, changes roles, and manages all care records.',
  [family]: 'Sees everything and manages handovers, medicines and documents with you.',
  [caregiver]: 'A hired or professional helper. Sees what is shared with caregivers.',
  [recipient]: 'The person receiving care. Sees their own care records.',
};

const roleTones: Record<string, Tone> = {
  [admin]: 'accepted',
  [family]: 'info',
  [caregiver]: 'progress',
  [recipient]: 'warning',
};
export const rolePill = (role: string): Pill => ({
  label: roleLabel(role),
  tone: roleTones[role] ?? 'neutral',
});

const roleOrder = [admin, family, caregiver, recipient];
const rank = (role: string) => {
  const at = roleOrder.indexOf(role);
  return at < 0 ? roleOrder.length : at;
};

/** The roster in a steady order: administrators, family, caregivers, the care recipient. */
export function sortMembers<M extends Pick<Member, 'role' | 'name'>>(members: readonly M[]): M[] {
  return [...members].sort(
    (a, b) => rank(a.role) - rank(b.role) || a.name.localeCompare(b.name, 'en'),
  );
}

/** Names that contain what was typed, case ignored; everyone when nothing was typed. */
export function searchMembers<M extends Pick<Member, 'name' | 'relationLabel'>>(
  members: readonly M[],
  typed: string,
): M[] {
  const q = typed.trim().toLowerCase();
  if (!q) return [...members];
  return members.filter((m) => (m.name + ' ' + (m.relationLabel ?? '')).toLowerCase().includes(q));
}

export type MemberAction = 'role' | 'promote' | 'remove';

/** What an administrator may do to another member; nothing to themselves or for anyone else. */
export function memberActions(
  member: Pick<Member, 'userId' | 'role'>,
  viewer: { userId: string; admin: boolean },
): MemberAction[] {
  if (!viewer.admin || member.userId === viewer.userId) return [];
  return ['role', ...(member.role === family ? (['promote'] as const) : []), 'remove'];
}

/** Why a circle cannot take a (second) care recipient; null while the place is open. */
export type CareReceiverPlace = 'MEMBER' | 'INVITED' | 'CREATOR' | null;

/**
 * Mirrors the server's rule (invitation-rules.mts): the place is taken by a member with the
 * role, by a pending invitation for it, or by the creator who said "I am the person receiving
 * care" while they are still a member. `changing` is the member whose role is being set: their
 * own place does not count against them.
 */
export function careReceiverPlace(
  facts: {
    members: readonly Pick<Member, 'userId' | 'role'>[];
    invites: readonly Pick<Invite, 'role' | 'status' | 'usedCount' | 'maxUses'>[];
    consent?: Pick<ConsentSummary, 'authorityType' | 'recordedBy'> | null | undefined;
  },
  changing?: string,
): CareReceiverPlace {
  if (facts.members.some((m) => m.role === recipient && m.userId !== changing)) return 'MEMBER';
  if (
    facts.consent?.authorityType === 'SELF' &&
    facts.members.some((m) => m.userId === facts.consent?.recordedBy)
  )
    return 'CREATOR';
  if (
    facts.invites.some(
      (i) => i.role === recipient && i.status === 'PENDING' && i.usedCount < i.maxUses,
    )
  )
    return 'INVITED';
  return null;
}

const placeNotes: Record<Exclude<CareReceiverPlace, null>, string> = {
  MEMBER: 'A circle has one care recipient, and this one already has theirs.',
  CREATOR:
    'A circle has one care recipient. Here it is the person who created the circle for themselves.',
  INVITED:
    'A circle has one care recipient, and an invitation for that place is still open. Revoke it to invite someone else.',
};
export const careReceiverNote = (place: CareReceiverPlace): string =>
  place ? placeNotes[place] : '';

/** The roles an invitation or a role change may offer. */
export const offeredRoles = (place: CareReceiverPlace, current?: string): string[] => [
  ...(current === admin ? [admin] : []),
  family,
  caregiver,
  ...(place === null || current === recipient ? [recipient] : []),
];

// ---- Invitations ----

/** An invitation made for one email address, as opposed to a code anyone holding it can use. */
export const byEmail = (i: Pick<Invite, 'email' | 'needsApproval'>): boolean =>
  typeof i.email === 'string' || i.needsApproval === false;

export const inviteTitle = (i: Pick<Invite, 'email' | 'needsApproval'>): string =>
  i.email ?? (byEmail(i) ? 'Invitation for one email address' : 'Code to share');

export function invitePill(i: Pick<Invite, 'status' | 'email' | 'needsApproval'>): Pill {
  if (i.status === 'PENDING')
    return { label: byEmail(i) ? 'Waiting to join' : 'Open', tone: 'warning' };
  if (i.status === 'ACCEPTED') return { label: byEmail(i) ? 'Joined' : 'Used up', tone: 'success' };
  if (i.status === 'REVOKED') return { label: 'Revoked', tone: 'danger' };
  return { label: 'Expired', tone: 'neutral' };
}

/** How the person gets in, in a few words. */
export const inviteHow = (i: Pick<Invite, 'email' | 'needsApproval'>): string =>
  byEmail(i) ? 'Joins without approval' : 'You approve each request';

/** "2 of 5 used" for a code several people can use; nothing for a one-person invitation. */
export function inviteUsage(
  i: Pick<Invite, 'usedCount' | 'maxUses'>,
): { text: string; used: number; of: number } | null {
  if (i.maxUses <= 1) return null;
  const used = Math.max(0, Math.min(i.usedCount, i.maxUses));
  return { text: used + ' of ' + i.maxUses + ' used', used, of: i.maxUses };
}

const minute = 60_000,
  hour = 60 * minute,
  day = 24 * hour;
const count = (n: number, unit: string) => n + ' ' + unit + (n === 1 ? '' : 's');

/** "Expires in 2 days"; `soon` in the last 24 hours. Empty once the time has passed. */
export function inviteExpiry(expiresAt: string, now: number): { text: string; soon: boolean } {
  const left = Date.parse(expiresAt) - now;
  if (!Number.isFinite(left) || left <= 0) return { text: '', soon: false };
  if (left >= 2 * day)
    return { text: 'Expires in ' + count(Math.floor(left / day), 'day'), soon: false };
  if (left >= day) return { text: 'Expires tomorrow', soon: false };
  if (left >= hour)
    return { text: 'Expires in ' + count(Math.floor(left / hour), 'hour'), soon: true };
  return {
    text: 'Expires in ' + count(Math.max(1, Math.floor(left / minute)), 'minute'),
    soon: true,
  };
}

export type InviteAction = 'share' | 'rotate' | 'remember' | 'revoke';

/** What an open invitation offers; a used, expired or revoked one offers nothing. */
export function inviteActions(
  i: Pick<Invite, 'status' | 'canRevealCode' | 'canRotateCode'>,
): InviteAction[] {
  if (i.status !== 'PENDING') return [];
  return [
    ...(i.canRevealCode ? (['share'] as const) : []),
    ...(i.canRotateCode ? (['rotate'] as const) : []),
    // An invitation from before codes were kept: its creator can hand the original back.
    ...(i.canRotateCode && !i.canRevealCode ? (['remember'] as const) : []),
    'revoke',
  ];
}
export const inviteActionLabel = (
  action: InviteAction,
  i: Pick<Invite, 'canRevealCode'>,
): string =>
  action === 'share'
    ? 'Share code'
    : action === 'rotate'
      ? i.canRevealCode
        ? 'Replace code'
        : 'Generate new code'
      : action === 'remember'
        ? 'Save the original code'
        : 'Revoke';

// ---- Join requests ----

export function requestPill(r: Pick<AdminRedemption, 'status'>): Pill {
  if (r.status === 'PENDING_APPROVAL') return { label: 'Waiting for you', tone: 'warning' };
  if (r.status === 'APPROVED') return { label: 'Approved', tone: 'success' };
  return { label: 'Rejected', tone: 'danger' };
}
export const requestName = (r: Pick<AdminRedemption, 'name'>): string => r.name || 'Someone';
export const waitingCount = (requests: readonly Pick<AdminRedemption, 'status'>[]): number =>
  requests.filter((r) => r.status === 'PENDING_APPROVAL').length;

// ---- Creating an invitation ----

/** The size of one request (contract `emails.maxItems`); more people take a second request. */
export const MAX_INVITE_ADDRESSES = 50;
export const MIN_SHARED_USES = 2;
export const MAX_SHARED_USES = 10;

// One @, something on each side, a dot in the domain, no spaces. The server decides for real.
const mailbox = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type ParsedAddresses = {
  /** Lower-cased, in the order typed, each once. */
  addresses: string[];
  /** Entries that are not an email address, as typed. */
  invalid: string[];
};

/** Addresses typed one per line or separated by commas, semicolons or spaces. */
export function parseAddresses(typed: string): ParsedAddresses {
  const addresses: string[] = [],
    invalid: string[] = [];
  for (const raw of typed.split(/[\s,;]+/)) {
    const entry = raw.trim();
    if (!entry) continue;
    const address = entry.toLowerCase();
    if (!mailbox.test(address) || address.length > 254) {
      if (!invalid.includes(entry)) invalid.push(entry);
    } else if (!addresses.includes(address)) addresses.push(address);
  }
  return { addresses, invalid };
}

export type InviteDraft = {
  role: string;
  relation: string;
  how: 'code' | 'email';
  /** For a code: one person or several. */
  people: 'one' | 'several';
  /** How many people a shared code admits when `people` is 'several'. */
  uses: number;
  /** What was typed into the addresses field. */
  addresses: string;
};

/** What is wrong with an invitation before it is sent, for the line at its field; null if nothing. */
export function inviteProblem(
  draft: InviteDraft,
): { field: 'addresses' | 'uses'; text: string } | null {
  if (draft.how === 'email') {
    const { addresses, invalid } = parseAddresses(draft.addresses);
    const first = invalid[0];
    if (first !== undefined)
      return {
        field: 'addresses',
        text:
          '“' +
          (first.length > 60 ? first.slice(0, 60) + '…' : first) +
          '” is not an email address.' +
          (invalid.length > 1 ? ' ' + (invalid.length - 1) + ' more need checking.' : ''),
      };
    if (!addresses.length) return { field: 'addresses', text: 'Enter at least one email address.' };
    if (draft.role === recipient && addresses.length > 1)
      return {
        field: 'addresses',
        text: 'A circle has one care recipient, so this invitation takes one email address.',
      };
    if (addresses.length > MAX_INVITE_ADDRESSES)
      return {
        field: 'addresses',
        text:
          'One invitation takes up to ' +
          MAX_INVITE_ADDRESSES +
          ' addresses; this has ' +
          addresses.length +
          '. Send the rest in a second one.',
      };
    return null;
  }
  if (
    draft.people === 'several' &&
    draft.role !== recipient &&
    !(
      Number.isInteger(draft.uses) &&
      draft.uses >= MIN_SHARED_USES &&
      draft.uses <= MAX_SHARED_USES
    )
  )
    return {
      field: 'uses',
      text: 'Choose a number from ' + MIN_SHARED_USES + ' to ' + MAX_SHARED_USES + '.',
    };
  return null;
}

export type InviteRequestBody = {
  role: string;
  relationLabel?: string;
  maxUses: number;
  emails?: string[];
};

/** The body of `POST /groups/{id}/invites` for a draft that has no problem. */
export function inviteRequest(draft: InviteDraft): InviteRequestBody {
  const base = { role: draft.role, ...relationshipFields(draft.role, draft.relation) };
  if (draft.how === 'email')
    return { ...base, maxUses: 1, emails: parseAddresses(draft.addresses).addresses };
  return {
    ...base,
    maxUses: draft.people === 'several' && draft.role !== recipient ? draft.uses : 1,
  };
}

/** The address that opens the app with the code in the part a browser sends to no server. */
export const inviteLink = (origin: string, code: string): string =>
  origin.replace(/\/+$/, '') + '/#invite=' + code;

/** What goes into the device's share sheet with a code to share. */
export function shareText(circle: string, link: string, code: string, product: string): string {
  return (
    'You are invited to join ' +
    (circle ? 'the care circle for ' + circle : 'a care circle') +
    ' on ' +
    product +
    '.\n\nOpen this link to join: ' +
    link +
    '\n\nIf the link does not open, use this code: ' +
    code
  );
}

/** What became of an invitation email, for the row of its address. */
export function deliveryPill(delivery: InviteIssued['delivery']): Pill & { sent: boolean } {
  if (delivery === 'SENT') return { label: 'Email sent', tone: 'success', sent: true };
  if (delivery === 'EMAIL_UNAVAILABLE')
    return { label: 'Not sent: email is not set up', tone: 'warning', sent: false };
  if (delivery === 'ADDRESS_NOT_EMAILED')
    return { label: 'Not sent: test address', tone: 'neutral', sent: false };
  if (delivery === 'DAILY_LIMIT')
    return { label: 'Not sent: today’s email allowance is used up', tone: 'warning', sent: false };
  return { label: 'Not sent: the email failed', tone: 'danger', sent: false };
}

/** One line on how a batch of invitation emails went. */
export function deliverySummary(issued: readonly Pick<InviteIssued, 'delivery'>[]): string {
  const sent = issued.filter((x) => x.delivery === 'SENT').length,
    total = issued.length;
  const made = count(total, 'invitation') + ' created. ';
  if (sent === total) return made + (total === 1 ? 'The email was sent.' : 'All emails were sent.');
  if (!sent)
    return (
      made +
      (total === 1
        ? 'No email was sent: send the link yourself.'
        : 'No emails were sent: send each person their link yourself.')
    );
  return (
    made +
    count(sent, 'email') +
    ' sent; send ' +
    (total - sent === 1 ? 'the other person' : 'the others') +
    ' their link yourself.'
  );
}

// ---- Refusals ----

const problems: Record<string, string> = {
  MFA_CONFIRMATION_CANCELLED: 'Authenticator confirmation cancelled. Nothing was changed.',
  MFA_REQUIRED: 'Authenticator confirmation is required.',
  INVITE_SECRET_NOT_REPLAYABLE:
    'That was already done. The list has been refreshed; open “Share code” to see the code.',
  VALIDATION_FAILED: 'Not saved. Some details were not accepted. Check what you entered.',
  CARE_RECIPIENT_EXISTS:
    'A circle has one care recipient, and this one already has theirs or an open invitation for that place.',
  DUPLICATE_MEMBER: 'That person is already in this care circle.',
  LAST_ADMIN_REQUIRED: 'A circle needs an administrator. Make someone else an administrator first.',
  VERSION_CONFLICT:
    'This changed while you were looking at it. The page has the latest; try again.',
  INVALID_TRANSITION: 'That is no longer possible. The page has the latest.',
  INVITE_USED: 'This invitation has been used up. Create a new one for this person.',
  INVITE_EXPIRED: 'This invitation has expired. Create a new one.',
  INVITE_NOT_FOUND:
    'This invitation does not work for this account. One sent by email works only for the account with that email address; a code may also have been mistyped, replaced or revoked.',
  INVITE_CREATOR_REQUIRED: 'Only the person who created this invitation can see its code.',
  INVITE_CODE_UNAVAILABLE:
    'The code of this invitation can no longer be shown. Replace it to get a new one.',
  SYNTHETIC_IDENTIFIER_REQUIRED:
    'In this test version only fictional @example.test addresses and invited testers can be invited.',
  GROUP_CAPACITY_REACHED: 'This circle is full. Remove someone or answer waiting requests first.',
  RATE_LIMITED: 'Too many attempts. Wait a few minutes and try again.',
  NOT_GROUP_MEMBER: 'You are no longer in this care circle.',
  INSUFFICIENT_GROUP_ROLE: 'Only an administrator of the circle can do that.',
  RESOURCE_NOT_FOUND: 'That is no longer there. The page has the latest.',
};

/** A refusal in words; an unknown code is shown as readable words, never with underscores. */
export const teamProblem = (code: string): string =>
  problems[code] ?? (code ? code.replaceAll('_', ' ').toLowerCase() : 'The request failed.');
