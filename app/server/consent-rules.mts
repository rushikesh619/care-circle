// Consent behind a care circle (PRD §4, doc 04 "consent/authority record before data entry").
// The creator states whether they are the care recipient or act for them with their agreement.
// No proof of authority is collected, so an authority reference and the reviewed type are
// refused. Each flow has its own notice: the synthetic flow records the test notice, the real
// flow the care-coordination notice (a draft until legal review; see doc 04).
import { isRecord } from './domain-types.mts';
import { ensure } from './rules.mts';
import { realFlow } from './app-env.mts';

export const NOTICE_VERSION = 'synthetic-v1';
export const CONSENT_SCOPE = 'SYNTHETIC_TEST_ONLY';
export const REAL_NOTICE_VERSION = 'v1-draft';
export const REAL_CONSENT_SCOPE = 'CARE_COORDINATION';
/** The notice version and scope a new circle must record in the given flow. */
export const consentTerms = (real: boolean = realFlow()) =>
  real
    ? { noticeVersion: REAL_NOTICE_VERSION, scope: REAL_CONSENT_SCOPE }
    : { noticeVersion: NOTICE_VERSION, scope: CONSENT_SCOPE };
/** Authority types a member can record for themselves when creating a circle. */
export const creationAuthorityTypes = ['SELF', 'AUTHORIZED_REPRESENTATIVE'];

/** A stored id: an ObjectId (anything with toHexString) or its 24-character hex text. */
type StoredId = { toHexString: () => string } | string;
export type ConsentRow = {
  authorityType?: unknown;
  noticeVersion?: unknown;
  recordedAt?: unknown;
  recordedBy?: StoredId | null;
};
export type ConsentSummary = {
  authorityType: string;
  noticeVersion?: string;
  recordedAt: string;
  recordedBy: string | null;
};

/** The authority type from a creation request, or CONSENT_REQUIRED when consent is not valid. */
export function consentInput(value: unknown, terms = consentTerms()): string {
  ensure(
    isRecord(value) &&
      value.noticeVersion === terms.noticeVersion &&
      value.scope === terms.scope &&
      typeof value.authorityType === 'string' &&
      creationAuthorityTypes.includes(value.authorityType) &&
      !value.authorityRef,
    422,
    'CONSENT_REQUIRED',
  );
  return value.authorityType;
}

const short = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 40;
const objectId = /^[a-f0-9]{24}$/i;
function idText(value: StoredId | null | undefined): string | null {
  const text = typeof value === 'string' ? value : value ? value.toHexString() : '';
  return objectId.test(text) ? text.toLowerCase() : null;
}

/**
 * What members may see of a stored consent record, in the contract's ConsentSummary shape: who
 * recorded it, when, under which notice and in what capacity. Null when the record lacks a usable
 * type or time, so a display never shows a made-up value. Evidence of authority and scope text
 * are never included.
 */
export function consentSummary(row: ConsentRow | null | undefined): ConsentSummary | null {
  if (!row || !short(row.authorityType)) return null;
  if (!(row.recordedAt instanceof Date) || Number.isNaN(row.recordedAt.getTime())) return null;
  return {
    authorityType: row.authorityType,
    ...(short(row.noticeVersion) ? { noticeVersion: row.noticeVersion } : {}),
    recordedAt: row.recordedAt.toISOString(),
    recordedBy: idText(row.recordedBy),
  };
}
