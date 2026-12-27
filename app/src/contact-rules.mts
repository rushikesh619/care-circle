// What is wrong with an emergency contact list, in plain words, before it is sent. The server
// enforces the same rules (contactsInput in server/group-rules.mts) but answers only with a code;
// a test keeps the two in step.
import { PUBLIC_NUMBERS, phoneBlank, phoneProblem } from './phone-rules.mts';

type ContactFields = {
  name: string;
  category: string;
  phone: string;
  otherPhones?: readonly string[];
};

function contactProblem(c: ContactFields, real: boolean): string | null {
  if (!c.name.trim()) return 'Enter a name.';
  if (real) {
    const numbers = [c.phone, ...(c.otherPhones ?? []).filter((n) => !phoneBlank(n))];
    const problem = numbers.map((n) => phoneProblem(n, true)).find(Boolean);
    if (problem) return problem;
    if (new Set(numbers).size < numbers.length) return 'The same number is added twice.';
  }
  if ((PUBLIC_NUMBERS as readonly string[]).includes(c.phone)) {
    if (c.category !== 'AMBULANCE')
      return c.phone + ' is a public emergency number. Set the category to AMBULANCE.';
    if (!/^public\b/i.test(c.name.trim()))
      return (
        c.phone +
        ' is a public emergency number. Start the name with “Public”, for example “Public ambulance”.'
      );
  }
  return null;
}

/** The first problem in the list, naming the contact it belongs to; null when all can be saved. */
export function contactsProblem(contacts: readonly ContactFields[], real: boolean): string | null {
  for (const [i, c] of contacts.entries()) {
    const problem = contactProblem(c, real),
      name = c.name.trim();
    if (problem) return 'Contact ' + (i + 1) + (name ? ' (' + name + ')' : '') + ': ' + problem;
  }
  return null;
}

/**
 * The list with the contact at `index` moved one place up (`by` -1) or down (+1). The order of
 * the list is the order contacts are saved in, and so who is called first. A move off either
 * end, or of a contact that is not there, changes nothing.
 */
export function moveContact<T>(contacts: readonly T[], index: number, by: -1 | 1): T[] {
  const to = index + by,
    next = [...contacts];
  if (index < 0 || index >= next.length || to < 0 || to >= next.length) return next;
  [next[index], next[to]] = [next[to] as T, next[index] as T];
  return next;
}

/**
 * The contact with one of its extra numbers as the default: the number the Call button uses,
 * which is the first one. The two numbers change places, so every other number stays where it
 * was. An extra number that is blank or not there changes nothing.
 */
export function withDefaultNumber<T extends { phone: string; otherPhones?: readonly string[] }>(
  contact: T,
  extra: number,
): T {
  const other = contact.otherPhones ?? [],
    chosen = other[extra];
  if (chosen === undefined || phoneBlank(chosen)) return contact;
  return {
    ...contact,
    phone: chosen,
    otherPhones: other.map((n, i) => (i === extra ? contact.phone : n)),
  };
}
