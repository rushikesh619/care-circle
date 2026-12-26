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
