// What the SOS card shows for a care recipient (AC-09, UI design §SOS card). Every field always
// has a row: a value that was never recorded reads "Unknown" and is flagged so the card can set
// it apart, an explicitly empty allergy or condition list reads "None known", and nothing is
// filled in on the member's behalf. Pure functions so the card and the edit form share one rule.
import { formatContactPhones, formatPhone } from './phone-rules.mts';

/** Oldest date of birth the form accepts, in whole years (the server applies the same limit). */
export const MAX_AGE_YEARS = 130;
export const UNKNOWN = 'Unknown';
export const NONE_KNOWN = 'None known';
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const genderLabels: Record<string, string> = { MALE: 'Male', FEMALE: 'Female', OTHER: 'Other' };

type DateParts = { y: number; m: number; d: number };
function parts(value: unknown): DateParts | null {
  const match = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])],
    date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
    ? { y, m, d }
    : null;
}

/** Today's calendar date (YYYY-MM-DD) in the circle's timezone; UTC if the zone is unusable. */
export function todayIn(timezone: string, now: Date = new Date()): string {
  const format = (timeZone: string) => {
    const p = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const pick = (type: string) => p.find((x) => x.type === type)?.value ?? '';
    return pick('year') + '-' + pick('month') + '-' + pick('day');
  };
  try {
    return format(timezone);
  } catch {
    return format('UTC');
  }
}

/** Completed years between a date of birth and today; null when either date is unusable. */
export function ageOn(dob: unknown, today: string): number | null {
  const born = parts(dob),
    now = parts(today);
  if (!born || !now) return null;
  const age = now.y - born.y - (now.m < born.m || (now.m === born.m && now.d < born.d) ? 1 : 0);
  return age >= 0 ? age : null;
}

/** Earliest date of birth the form accepts for the given today (YYYY-MM-DD). */
export function earliestDob(today: string): string {
  return String(Number(today.slice(0, 4)) - MAX_AGE_YEARS).padStart(4, '0') + today.slice(4);
}

/** Why a typed date of birth cannot be saved, or '' when it can. Blank means unknown. */
export function dobProblem(value: string, today: string): string {
  if (!value) return '';
  if (!parts(value)) return 'Enter the date of birth as a valid date.';
  if (value > today) return 'Date of birth cannot be in the future.';
  if (value < earliestDob(today))
    return 'Date of birth cannot be more than ' + MAX_AGE_YEARS + ' years ago.';
  return '';
}

/** One allergy or condition on the card: what it is, and its reaction or notes when recorded. */
export type SosEntry = { name: string; details?: string };
/** A card row. List rows (allergies, conditions) also carry their entries, one per line. */
export type SosRow = { label: string; value: string; known: boolean; entries?: SosEntry[] };
type SosContact = {
  name: string;
  category: string;
  phone: string;
  otherPhones?: readonly string[];
  priority: number;
};
export type SosGroup = {
  recipient: {
    dob?: string | null;
    gender?: string;
    bloodGroup?: string;
    allergies?: readonly (SosEntry | string)[] | null;
    chronicConditions?: readonly (SosEntry | string)[] | null;
  };
  preferredHospital?: string | null;
  insurance?: { provider?: string; policyNumber?: string; tpaPhone?: string } | null;
  emergencyContacts?: SosContact[];
};

const unknown = (label: string): SosRow => ({ label, value: UNKNOWN, known: false });
const known = (label: string, value: string): SosRow => ({ label, value, known: true });
const textRow = (label: string, value: unknown): SosRow =>
  typeof value === 'string' && value.trim() ? known(label, value.trim()) : unknown(label);
const coded = (label: string, value: unknown, labels?: Record<string, string>): SosRow =>
  typeof value === 'string' && value && value !== 'UNKNOWN'
    ? known(label, labels?.[value] ?? value)
    : unknown(label);
/** An entry as recorded; a plain string (a snapshot saved before details existed) is its name. */
function entryOf(x: unknown): SosEntry | null {
  if (typeof x === 'string') return x.trim() ? { name: x.trim() } : null;
  if (typeof x !== 'object' || x === null) return null;
  const { name, details } = x as { name?: unknown; details?: unknown };
  if (typeof name !== 'string' || !name.trim()) return null;
  return typeof details === 'string' && details.trim()
    ? { name: name.trim(), details: details.trim() }
    : { name: name.trim() };
}
/** One entry as text: "Peanuts — itching" or just "Peanuts". */
export const entryText = (e: SosEntry) => (e.details ? e.name + ' — ' + e.details : e.name);
// null or missing: never recorded. []: a member stated there are none. Otherwise the entries.
function listRow(label: string, value: unknown): SosRow {
  if (!Array.isArray(value)) return unknown(label);
  const items: unknown[] = value;
  const entries = items.map(entryOf).filter((x): x is SosEntry => x !== null);
  return entries.length
    ? { ...known(label, entries.map(entryText).join('; ')), entries }
    : known(label, NONE_KNOWN);
}

/** The SOS card's rows, in display order. `today` is the circle's current date (YYYY-MM-DD). */
export function sosRows(group: SosGroup, today: string): SosRow[] {
  const r = group.recipient,
    born = parts(r.dob),
    age = ageOn(r.dob, today),
    doctor = [...(group.emergencyContacts ?? [])]
      .filter((c) => c.category === 'DOCTOR')
      .sort((a, b) => a.priority - b.priority)[0],
    insurance = group.insurance
      ? [
          group.insurance.provider,
          group.insurance.policyNumber && 'Policy ' + group.insurance.policyNumber,
          group.insurance.tpaPhone && 'TPA ' + formatPhone(group.insurance.tpaPhone),
        ].filter((x): x is string => !!x)
      : [];
  return [
    born
      ? known(
          'Date of birth',
          born.d +
            ' ' +
            months[born.m - 1] +
            ' ' +
            born.y +
            (age === null ? '' : ' · ' + age + (age === 1 ? ' year' : ' years')),
        )
      : unknown('Date of birth'),
    coded('Gender', r.gender, genderLabels),
    coded('Blood group', r.bloodGroup),
    listRow('Allergies', r.allergies),
    listRow('Conditions', r.chronicConditions),
    textRow('Preferred hospital', group.preferredHospital),
    doctor ? known('Doctor', doctor.name + ' · ' + formatContactPhones(doctor)) : unknown('Doctor'),
    insurance.length ? known('Insurance', insurance.join(' · ')) : unknown('Insurance'),
  ];
}
