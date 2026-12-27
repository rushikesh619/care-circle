import { sameId, type EntityId } from './domain-types.mts';
import { phoneAllowed, phoneRefusal } from './app-env.mts';
import { ensure } from './rules.mts';
export const admin = 'PRIMARY_ADMIN',
  family = 'FAMILY_MEMBER',
  recipient = 'CARE_RECIPIENT',
  caregiver = 'CAREGIVER';
export const eligible = (r: string) => [admin, family, caregiver].includes(r);
/**
 * Relationship label for a membership or invitation. Caregivers are hired or professional
 * helpers, so a family relationship does not apply: any supplied value is discarded. Every other
 * role needs a non-empty label of at most 100 characters (enforced by the contract).
 */
export function relationFor(role: string, raw: unknown): string | null {
  if (role === caregiver) return null;
  const label = typeof raw === 'string' ? raw.trim() : '';
  ensure(label, 422, 'VALIDATION_FAILED');
  return label;
}
/** Relationship exposed in responses: none for caregivers, including labels stored earlier. */
export const relationShown = (x: { role: string; relationLabel?: string | null }) =>
  x.role === caregiver ? undefined : (x.relationLabel ?? undefined);
export const inviteStatus = (i: { status: string; expiresAt: Date }, now = new Date()) =>
  i.status === 'PENDING' && +i.expiresAt <= +now ? 'EXPIRED' : i.status;
type Membership = { userId: EntityId; role: string; removedAt?: Date | null };
export function membershipChange(
  members: Membership[],
  current: Membership | null | undefined,
  nextRole: string | null,
) {
  const active = members.filter((m) => !m.removedAt);
  const others = active.filter((m) => !sameId(m.userId, current?.userId));
  ensure(
    nextRole !== admin || current?.role === admin || current?.role === family,
    422,
    'INVALID_TRANSITION',
  );
  if (current?.role === admin && nextRole !== admin)
    ensure(
      others.some((m) => m.role === admin),
      409,
      'LAST_ADMIN_REQUIRED',
    );
  if (nextRole === recipient)
    ensure(!others.some((m) => m.role === recipient), 409, 'DUPLICATE_MEMBER');
  if (!current || current.removedAt) ensure(active.length < 100, 422, 'GROUP_CAPACITY_REACHED');
}
type Contact = {
  id?: string;
  name: string;
  category: string;
  phone: string;
  /** More numbers for the same contact, after the main one. */
  otherPhones?: string[];
  priority: number;
  verifiedAt?: Date | string | null;
  verifiedBy?: EntityId | null;
};
export function contactsInput(contacts: Contact[]) {
  const priorities = new Set<number>(),
    ids = new Set<string>();
  for (const x of contacts) {
    ensure(
      x.name.trim() && !priorities.has(x.priority) && (!x.id || !ids.has(x.id.toLowerCase())),
      422,
      'VALIDATION_FAILED',
    );
    // Labeled public emergency codes are always accepted. Otherwise the synthetic flow takes only
    // reserved fictional numbers and the real flow any number in international format.
    ensure(phoneAllowed(x.phone) || ['112', '108', '102'].includes(x.phone), 422, phoneRefusal());
    // Extra numbers follow the same rules, and none repeats another number of the contact.
    const other = x.otherPhones ?? [];
    ensure(
      other.length <= 4 && new Set([x.phone, ...other]).size === other.length + 1,
      422,
      'VALIDATION_FAILED',
    );
    for (const n of other)
      ensure(phoneAllowed(n) || ['112', '108', '102'].includes(n), 422, phoneRefusal());
    ensure(!x.verifiedAt, 422, 'SYNTHETIC_DATA_ONLY');
    if (['112', '108', '102'].includes(x.phone))
      ensure(/^public\b/i.test(x.name) && x.category === 'AMBULANCE', 422, 'VALIDATION_FAILED');
    priorities.add(x.priority);
    if (x.id) ids.add(x.id.toLowerCase());
  }
}

const numbersOf = (c: Contact) => [c.phone, ...(c.otherPhones ?? [])].sort().join('|');

// Confirmation is a member attestation for a saved synthetic contact, not OTP or phone ownership proof.
// It is about who the contact is and which numbers reach them. Which of those numbers is the
// default (the first) and where the contact stands in the list are not part of it, so choosing
// another default or moving the contact keeps the confirmation; a number added, removed or
// changed ends it.
export function retainContactConfirmation(before: Contact | null | undefined, next: Contact) {
  if (
    before &&
    before.verifiedAt &&
    before.name === next.name &&
    before.category === next.category &&
    numbersOf(before) === numbersOf(next)
  )
    return { verifiedAt: before.verifiedAt, verifiedBy: before.verifiedBy ?? null };
  return { verifiedAt: null, verifiedBy: null };
}
