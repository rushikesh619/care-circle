import { ensure } from './rules.mjs';
export const admin = 'PRIMARY_ADMIN',
  family = 'FAMILY_MEMBER',
  recipient = 'CARE_RECIPIENT',
  caregiver = 'CAREGIVER';
export const eligible = (r) => [admin, family, caregiver].includes(r);
export const inviteStatus = (i, now = new Date()) =>
  i.status === 'PENDING' && +i.expiresAt <= +now ? 'EXPIRED' : i.status;
export function membershipChange(members, current, nextRole) {
  const active = members.filter((m) => !m.removedAt);
  const others = active.filter((m) => String(m.userId) !== String(current?.userId));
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
export function contactsInput(contacts) {
  const priorities = new Set(),
    ids = new Set();
  for (const x of contacts) {
    ensure(
      x.name.trim() && !priorities.has(x.priority) && (!x.id || !ids.has(x.id.toLowerCase())),
      422,
      'VALIDATION_FAILED',
    );
    // Only reserved fictional NANP numbers or labeled public emergency codes in this staging build.
    ensure(
      /^\+120255501\d{2}$/.test(x.phone) || ['112', '108', '102'].includes(x.phone),
      422,
      'SYNTHETIC_PHONE_REQUIRED',
    );
    ensure(!x.verifiedAt, 422, 'SYNTHETIC_DATA_ONLY');
    if (['112', '108', '102'].includes(x.phone))
      ensure(/^public\b/i.test(x.name) && x.category === 'AMBULANCE', 422, 'VALIDATION_FAILED');
    priorities.add(x.priority);
    if (x.id) ids.add(x.id.toLowerCase());
  }
}

// Confirmation is a member attestation for a saved synthetic contact, not OTP or phone ownership proof.
export function retainContactConfirmation(before, next) {
  if (
    before &&
    before.verifiedAt &&
    ['name', 'category', 'phone'].every((k) => before[k] === next[k])
  )
    return { verifiedAt: before.verifiedAt, verifiedBy: before.verifiedBy ?? null };
  return { verifiedAt: null, verifiedBy: null };
}
