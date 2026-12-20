// Creating a care circle in three steps (Phase 5b): circle and recipient, optional health
// details, consent. Pure rules for what each step may send and how recorded consent is shown.
// A detail the creator skips is left out of the request, so the server stores it as unknown
// (AC-09); nothing is filled in on their behalf.
import { dobProblem } from './sos-rules.mts';

export const NOTICE_VERSION = 'synthetic-v1';
export const CONSENT_SCOPE = 'SYNTHETIC_TEST_ONLY';
export const authorityChoices = [
  { value: 'SELF', label: 'I am the person receiving care' },
  { value: 'AUTHORIZED_REPRESENTATIVE', label: 'I am acting for them with their agreement' },
] as const;
export type Authority = (typeof authorityChoices)[number]['value'];
/** How a health list is recorded: not recorded, explicitly none, or the listed entries. */
export type ListMode = 'unknown' | 'none' | 'list';

/** Lines of a typed list: null (unknown), [] (none known) or the trimmed non-blank lines. */
export function healthList(mode: string, text: string): string[] | null {
  if (mode === 'unknown') return null;
  if (mode === 'none') return [];
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

/** Why a typed list cannot be saved, or '' when it can. */
export function healthListProblem(mode: string, text: string): string {
  const items = healthList(mode, text);
  return mode !== 'list' ||
    (items && items.length >= 1 && items.length <= 50 && items.every((x) => x.length <= 200))
    ? ''
    : 'Enter 1–50 items, one per line, at most 200 characters each.';
}

export type HealthDraft = {
  dob: string;
  gender: string;
  bloodGroup: string;
  allergyMode: string;
  allergies: string;
  conditionMode: string;
  conditions: string;
};
/** Step 2 as it starts, and as "Skip for now" leaves it: everything unknown. */
export const unknownHealth: HealthDraft = {
  dob: '',
  gender: 'UNKNOWN',
  bloodGroup: 'UNKNOWN',
  allergyMode: 'unknown',
  allergies: '',
  conditionMode: 'unknown',
  conditions: '',
};

/** First problem that stops step 2 from continuing, or '' when it can. */
export function healthProblem(draft: HealthDraft, today: string): string {
  return (
    dobProblem(draft.dob, today) ||
    healthListProblem(draft.allergyMode, draft.allergies) ||
    healthListProblem(draft.conditionMode, draft.conditions)
  );
}

export type CreationDraft = {
  group: string;
  recipient: string;
  timezone: string;
  health: HealthDraft;
  authority: Authority;
};

/**
 * The POST /groups body. Unknown details are omitted, not sent as placeholder values. `terms`
 * are the consent notice version and scope of the running flow (synthetic unless given).
 */
export function creationBody(
  draft: CreationDraft,
  terms: { noticeVersion: string; scope: string } = {
    noticeVersion: NOTICE_VERSION,
    scope: CONSENT_SCOPE,
  },
) {
  const h = draft.health,
    allergies = healthList(h.allergyMode, h.allergies),
    conditions = healthList(h.conditionMode, h.conditions);
  return {
    name: draft.group.trim(),
    timezone: draft.timezone,
    recipient: {
      name: draft.recipient.trim(),
      ...(h.dob ? { dob: h.dob } : {}),
      ...(h.gender && h.gender !== 'UNKNOWN' ? { gender: h.gender } : {}),
      ...(h.bloodGroup && h.bloodGroup !== 'UNKNOWN' ? { bloodGroup: h.bloodGroup } : {}),
      ...(allergies ? { allergies } : {}),
      ...(conditions ? { chronicConditions: conditions } : {}),
    },
    consent: {
      authorityType: draft.authority,
      noticeVersion: terms.noticeVersion,
      scope: terms.scope,
    },
  };
}

const capacity: Record<string, string> = {
  SELF: 'as the person receiving care',
  AUTHORIZED_REPRESENTATIVE: 'acting for the recipient with their agreement',
};
function dayIn(timezone: string, at: Date): string {
  const format = (timeZone: string) =>
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(at);
  try {
    return format(timezone);
  } catch {
    return format('UTC');
  }
}

export type ConsentShown = {
  authorityType: string;
  noticeVersion?: string;
  recordedAt: string;
  recordedBy?: string | null;
};

/**
 * One line describing the recorded consent, e.g. "Consent recorded 20 Dec 2026 by Asha, acting
 * for the recipient with their agreement · notice synthetic-v1". Parts that are not known (a
 * recorder who has left the circle, an unrecognised capacity, a missing notice version) are left
 * out. Returns '' when there is no usable record.
 */
export function consentLine(
  consent: ConsentShown | null | undefined,
  members: ReadonlyArray<{ userId: string; name: string }>,
  timezone: string,
): string {
  if (!consent) return '';
  const at = new Date(consent.recordedAt);
  if (Number.isNaN(at.getTime())) return '';
  const recorder = consent.recordedBy
      ? members.find((m) => m.userId === consent.recordedBy)?.name
      : undefined,
    role = capacity[consent.authorityType];
  return (
    'Consent recorded ' +
    dayIn(timezone, at) +
    (recorder ? ' by ' + recorder : '') +
    (role ? ', ' + role : '') +
    (consent.noticeVersion ? ' · notice ' + consent.noticeVersion : '')
  );
}
