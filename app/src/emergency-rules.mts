// What the Emergency view shows and in which order. Pure functions over the same records the
// SOS card uses, so the view, the shared text and the tests follow one rule.
import { formatPhone, isIndianPhone, PUBLIC_NUMBERS } from './phone-rules.mts';
import { entryText, sosRows, type SosGroup, type SosRow } from './sos-rules.mts';

/** India's single emergency number; the view offers it first. */
export const EMERGENCY_NUMBER = '112';

/**
 * A `tel:` link for a stored number, or null when the number is not one a phone can dial as
 * stored: only complete Indian mobile and landline numbers and the public numbers 112, 108 and
 * 102 become links. Anything else (an older record, a reserved test number) stays plain text.
 */
export function telHref(phone: string): string | null {
  if ((PUBLIC_NUMBERS as readonly string[]).includes(phone)) return 'tel:' + phone;
  return isIndianPhone(phone) ? 'tel:' + phone.replaceAll(' ', '') : null;
}

const categoryLabels: Record<string, string> = {
  AMBULANCE: 'Ambulance',
  DOCTOR: 'Doctor',
  HOSPITAL: 'Hospital',
  FAMILY: 'Family',
  INSURANCE: 'Insurance',
};

export type EmergencyContact = {
  id?: string;
  name: string;
  category: string;
  phone: string;
  otherPhones?: readonly string[];
  notes?: string;
  priority: number;
};
export type CallNumber = { display: string; href: string | null };
export type CallEntry = {
  key: string;
  name: string;
  /** The contact's kind in words, e.g. "Ambulance". */
  kind: string;
  notes: string;
  numbers: CallNumber[];
};

/**
 * Who to call, in order: ambulance contacts first, then everyone else, each by its saved
 * priority (ties keep the saved order). The emergency number has its own button at the top of
 * the view, so it is not repeated here; a contact that holds nothing else is left out.
 */
export function callList(contacts: readonly EmergencyContact[] | undefined): CallEntry[] {
  const rank = (c: EmergencyContact) => (c.category === 'AMBULANCE' ? 0 : 1);
  return (contacts ?? [])
    .map((contact, index) => ({ contact, index }))
    .sort(
      (a, b) =>
        rank(a.contact) - rank(b.contact) ||
        a.contact.priority - b.contact.priority ||
        a.index - b.index,
    )
    .map(({ contact, index }) => ({
      key: contact.id ?? 'contact-' + index,
      name: contact.name,
      kind: categoryLabels[contact.category] ?? 'Contact',
      notes: (contact.notes ?? '').trim(),
      numbers: [contact.phone, ...(contact.otherPhones ?? [])]
        .filter((phone, i, all) => phone !== EMERGENCY_NUMBER && all.indexOf(phone) === i)
        .map((phone) => ({ display: formatPhone(phone), href: telHref(phone) })),
    }))
    .filter((entry) => entry.numbers.length > 0);
}

/** How many contacts the Today page's emergency card shows before "See all". */
export const FIRST_TO_CALL = 2;

export type FirstCall = {
  key: string;
  name: string;
  kind: string;
  notes: string;
  /** The contact's default number: the one saved first. */
  number: CallNumber;
  /** How many more numbers the contact has; they are in the Emergency view. */
  moreNumbers: number;
};

/**
 * The first contacts to call, in the Emergency view's order (ambulance contacts, then the others
 * as saved), each with its default number alone. `total` counts every contact that can be
 * called, so the card can say how many more the Emergency view lists.
 */
export function firstToCall(contacts: readonly EmergencyContact[] | undefined): {
  first: FirstCall[];
  total: number;
} {
  const all = callList(contacts);
  return {
    first: all.slice(0, FIRST_TO_CALL).map(({ numbers, ...entry }) => ({
      ...entry,
      number: numbers[0] as CallNumber,
      moreNumbers: numbers.length - 1,
    })),
    total: all.length,
  };
}

export type Medicine = { name: string; dosage: string; instructions: string; isActive: boolean };
/** Medicines being taken now, by name, as "name, dose" with the instructions kept apart. */
export function activeMedicines(
  medicines: readonly Medicine[] | undefined,
): { name: string; dosage: string; instructions: string }[] {
  return (medicines ?? [])
    .filter((m) => m.isActive)
    .map((m) => ({
      name: m.name.trim(),
      dosage: m.dosage.trim(),
      instructions: m.instructions.trim(),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

/** The view's rows by label, so each section can pick its own. */
export function emergencyRows(group: SosGroup, today: string): Record<string, SosRow> {
  return Object.fromEntries(sosRows(group, today).map((row) => [row.label, row]));
}

/**
 * Names of the emergency details nobody has recorded yet, in the order of the view. "None
 * known" counts as recorded: someone stated it.
 */
export function missingDetails(group: SosGroup, today: string): string[] {
  const missing = sosRows(group, today)
    .filter((row) => !row.known)
    .map((row) => row.label);
  return (group.emergencyContacts ?? []).length ? missing : [...missing, 'Emergency contacts'];
}

/** "3 emergency details are missing" in words, or '' when nothing is missing. */
export const missingSummary = (count: number): string =>
  count <= 0
    ? ''
    : count === 1
      ? '1 emergency detail is missing'
      : count + ' emergency details are missing';

/**
 * The emergency details as plain text for the device's share sheet or the clipboard. It says
 * only what is recorded ("Unknown" where nothing is) and when the records were last updated.
 */
export function shareText(input: {
  name: string;
  group: SosGroup;
  /** Medicines being taken now (see activeMedicines). */
  medicines: readonly { name: string; dosage: string }[];
  today: string;
  updated: string;
}): string {
  const rows = sosRows(input.group, input.today);
  const line = (row: SosRow) =>
    row.label + ': ' + (row.entries ? row.entries.map(entryText).join('; ') : row.value);
  const medicines = input.medicines.map(
    (m) => '- ' + [m.name, m.dosage].filter(Boolean).join(', '),
  );
  const contacts = callList(input.group.emergencyContacts).map(
    (c) => '- ' + c.name + ' (' + c.kind + '): ' + c.numbers.map((n) => n.display).join(' / '),
  );
  return [
    'Emergency details: ' + input.name,
    ...rows.map(line),
    'Current medicines:' + (medicines.length ? '' : ' none recorded'),
    ...medicines,
    'Emergency contacts:' + (contacts.length ? '' : ' none recorded'),
    ...contacts,
    'Last updated ' + input.updated + '.',
  ].join('\n');
}
