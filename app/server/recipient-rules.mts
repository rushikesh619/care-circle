// Care recipient profile, preferred hospital and insurance input rules (PRD §4, AC-09).
// Unknown is a value in its own right: a null date of birth, UNKNOWN gender or blood group and a
// null allergy or condition list all mean "not recorded". An empty list means "none known". No
// rule here invents a default for a field the member left out, and a partial edit keeps what is
// already stored.
import { isRecord } from './domain-types.mts';
import { ensure } from './rules.mts';
import { phoneAllowed, phoneRefusal } from './app-env.mts';

export const genders = ['MALE', 'FEMALE', 'OTHER', 'UNKNOWN'];
export const bloodGroups = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'UNKNOWN'];
/** Oldest date of birth accepted, in whole years before today. */
export const MAX_AGE_YEARS = 130;
const MAX_LIST_ITEMS = 50,
  MAX_ITEM_LENGTH = 200,
  MAX_DETAILS_LENGTH = 500,
  isoDate = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date written YYYY-MM-DD (rejects 2026-02-30 and similar). */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = isoDate.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])],
    date = new Date(Date.UTC(y, mo - 1, d));
  // Date.UTC maps years 0–99 to 1900–1999, so the year must round-trip as well.
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/**
 * Date of birth: null (unknown) or a calendar date that is not after `today` and not more than
 * MAX_AGE_YEARS before it. `today` is the current date in the circle's timezone, YYYY-MM-DD.
 */
export function dobInput(value: unknown, today: string): string | null {
  if (value === null) return null;
  ensure(isCalendarDate(value) && isCalendarDate(today), 422, 'VALIDATION_FAILED');
  const earliest = String(Number(today.slice(0, 4)) - MAX_AGE_YEARS).padStart(4, '0');
  // ISO dates of equal length order the same way as strings.
  ensure(value <= today && value >= earliest + today.slice(4), 422, 'VALIDATION_FAILED');
  return value;
}

/**
 * One allergy or condition: what it is (the allergen, or the condition) and optional details
 * (the reaction, or notes such as since when and treatment).
 */
export type HealthEntry = { name: string; details?: string };

/**
 * Allergy or condition list: null (unknown), [] (none known) or 1–50 entries. Each entry has a
 * name of 1–200 characters and optional details of at most 500; blank details are left out.
 * Entries are trimmed and repeated names (ignoring case) are stored once, in the order given.
 */
export function healthListInput(value: unknown): HealthEntry[] | null {
  if (value === null) return null;
  ensure(Array.isArray(value) && value.length <= MAX_LIST_ITEMS, 422, 'VALIDATION_FAILED');
  const seen = new Set<string>(),
    items: HealthEntry[] = [];
  for (const raw of value) {
    ensure(isRecord(raw), 422, 'VALIDATION_FAILED');
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    ensure(name && name.length <= MAX_ITEM_LENGTH, 422, 'VALIDATION_FAILED');
    ensure(raw.details === undefined || typeof raw.details === 'string', 422, 'VALIDATION_FAILED');
    const details = typeof raw.details === 'string' ? raw.details.trim() : '';
    ensure(details.length <= MAX_DETAILS_LENGTH, 422, 'VALIDATION_FAILED');
    const key = name.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      items.push(details ? { name, details } : { name });
    }
  }
  return items;
}

/**
 * A stored allergy or condition list as the API returns it. Lists saved before entries had
 * details hold plain strings; each reads as an entry with that name and no details.
 */
export function storedHealthList(value: unknown): HealthEntry[] | null | undefined {
  if (!Array.isArray(value)) return value === null ? null : undefined;
  const items: unknown[] = value;
  return items.flatMap((x): HealthEntry[] => {
    if (typeof x === 'string') return x.trim() ? [{ name: x.trim() }] : [];
    if (!isRecord(x) || typeof x.name !== 'string' || !x.name.trim()) return [];
    return typeof x.details === 'string' && x.details.trim()
      ? [{ name: x.name.trim(), details: x.details.trim() }]
      : [{ name: x.name.trim() }];
  });
}

/** A stored group with its recipient's health lists in the current entry shape. */
export function groupWithHealthEntries<T extends { recipient?: unknown }>(group: T): T {
  if (!isRecord(group.recipient)) return group;
  const recipient = { ...group.recipient };
  for (const key of ['allergies', 'chronicConditions']) {
    const list = storedHealthList(recipient[key]);
    if (list === undefined) delete recipient[key];
    else recipient[key] = list;
  }
  return { ...group, recipient };
}

/**
 * The recipient sub-document after an edit. Only supplied fields change; the name is always
 * required. Any edit clears the profile's review mark, and a client can never set that mark.
 */
export function recipientPatch(
  existing: Record<string, unknown>,
  input: unknown,
  today: string,
): Record<string, unknown> {
  ensure(isRecord(input), 422, 'VALIDATION_FAILED');
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  ensure(!Object.hasOwn(input, 'verifiedAt') && name, 422, 'SYNTHETIC_DATA_ONLY');
  const next: Record<string, unknown> = { ...existing, name, verifiedAt: null };
  if (input.dob !== undefined) next.dob = dobInput(input.dob, today);
  if (input.gender !== undefined) {
    ensure(
      typeof input.gender === 'string' && genders.includes(input.gender),
      422,
      'VALIDATION_FAILED',
    );
    next.gender = input.gender;
  }
  if (input.bloodGroup !== undefined) {
    ensure(
      typeof input.bloodGroup === 'string' && bloodGroups.includes(input.bloodGroup),
      422,
      'VALIDATION_FAILED',
    );
    next.bloodGroup = input.bloodGroup;
  }
  if (input.allergies !== undefined) next.allergies = healthListInput(input.allergies);
  if (input.chronicConditions !== undefined)
    next.chronicConditions = healthListInput(input.chronicConditions);
  return next;
}

/**
 * The recipient sub-document for a new circle. Only the name is required; every health detail
 * the creator skipped is stored as unknown (UNKNOWN or null), never as a guessed value.
 */
export function recipientAtCreation(input: unknown, today: string): Record<string, unknown> {
  const unknownProfile = {
    gender: 'UNKNOWN',
    bloodGroup: 'UNKNOWN',
    allergies: null,
    chronicConditions: null,
  };
  const recipient = recipientPatch(unknownProfile, input, today);
  // The review mark starts absent; it is only ever set by a later review.
  delete recipient.verifiedAt;
  return recipient;
}

/** Preferred hospital: null (unknown) or a trimmed name; a blank name is stored as unknown. */
export function hospitalInput(value: unknown): string | null {
  if (value === null) return null;
  ensure(typeof value === 'string', 422, 'VALIDATION_FAILED');
  return value.trim() || null;
}

export type Insurance = { provider?: string; policyNumber?: string; tpaPhone?: string };

/**
 * Insurance details: null clears them. Blank fields are dropped, and details with no field left
 * are stored as null (unknown) instead of an empty object.
 */
export function insuranceInput(value: unknown): Insurance | null {
  if (value === null) return null;
  ensure(isRecord(value), 422, 'VALIDATION_FAILED');
  const next: Insurance = {};
  for (const key of ['provider', 'policyNumber', 'tpaPhone'] as const) {
    const raw = value[key];
    if (raw === undefined) continue;
    ensure(typeof raw === 'string', 422, 'VALIDATION_FAILED');
    if (raw.trim()) next[key] = raw.trim();
  }
  // Same phone rule as emergency contacts: fictional numbers in the synthetic flow, any
  // international-format number in the real flow.
  ensure(!next.tpaPhone || phoneAllowed(next.tpaPhone), 422, phoneRefusal());
  return Object.keys(next).length ? next : null;
}
