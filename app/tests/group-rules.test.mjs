import test from 'node:test';
import assert from 'node:assert/strict';
import {
  membershipChange,
  contactsInput,
  relationFor,
  relationShown,
  inviteStatus,
  admin,
  family,
  recipient,
  caregiver,
} from '../server/group-rules.mjs';
const a = { userId: 'a', role: admin },
  b = { userId: 'b', role: family },
  r = { userId: 'r', role: recipient };
test('last admin and single recipient guards', () => {
  assert.throws(() => membershipChange([a, b], a, null), { code: 'LAST_ADMIN_REQUIRED' });
  assert.doesNotThrow(() => membershipChange([a, { ...b, role: admin }], a, family));
  assert.throws(() => membershipChange([a, b, r], b, recipient), { code: 'DUPLICATE_MEMBER' });
  assert.throws(() => membershipChange([a], null, admin), { code: 'INVALID_TRANSITION' });
});
test('membership cap', () => {
  const ms = Array.from({ length: 100 }, (_, i) => ({
    userId: String(i),
    role: i === 0 ? admin : caregiver,
  }));
  assert.throws(() => membershipChange(ms, null, family), { code: 'GROUP_CAPACITY_REACHED' });
});
test('invite expiration is derived independently of TTL', () => {
  const now = new Date('2026-12-08T00:00:00Z');
  assert.equal(inviteStatus({ status: 'PENDING', expiresAt: now }, now), 'EXPIRED');
  assert.equal(inviteStatus({ status: 'REVOKED', expiresAt: now }, now), 'REVOKED');
});
test('contact uniqueness and synthetic phone guard', () => {
  const x = { name: 'Fictional doctor', category: 'DOCTOR', phone: '+12025550101', priority: 1 };
  assert.doesNotThrow(() => contactsInput([x]));
  assert.throws(() => contactsInput([x, x]));
  assert.throws(() => contactsInput([{ ...x, phone: '9999999999' }]));
  assert.throws(() => contactsInput([{ ...x, verifiedAt: new Date() }]));
  assert.throws(() => contactsInput([{ ...x, phone: '112' }]));
  assert.doesNotThrow(() =>
    contactsInput([{ ...x, name: 'Public emergency', category: 'AMBULANCE', phone: '112' }]),
  );
});

test('caregivers have no relationship; every other role requires one', () => {
  assert.equal(relationFor('CAREGIVER', undefined), null);
  assert.equal(relationFor('CAREGIVER', 'Hired nurse'), null);
  assert.equal(relationFor('FAMILY_MEMBER', '  Daughter '), 'Daughter');
  assert.equal(relationFor('CARE_RECIPIENT', 'Self'), 'Self');
  assert.equal(relationFor('PRIMARY_ADMIN', 'Son'), 'Son');
  for (const [role, raw] of [
    ['FAMILY_MEMBER', undefined],
    ['FAMILY_MEMBER', null],
    ['FAMILY_MEMBER', '   '],
    ['CARE_RECIPIENT', ''],
    ['PRIMARY_ADMIN', 42],
  ])
    assert.throws(
      () => relationFor(role, raw),
      (error) => error.status === 422 && error.code === 'VALIDATION_FAILED',
      role + ':' + String(raw),
    );
});

test('responses omit caregiver relationships, including labels stored earlier', () => {
  assert.equal(relationShown({ role: 'CAREGIVER', relationLabel: 'Legacy label' }), undefined);
  assert.equal(relationShown({ role: 'CAREGIVER', relationLabel: null }), undefined);
  assert.equal(relationShown({ role: 'FAMILY_MEMBER', relationLabel: 'Son' }), 'Son');
  assert.equal(relationShown({ role: 'FAMILY_MEMBER', relationLabel: null }), undefined);
});
