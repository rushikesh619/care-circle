import test from 'node:test';
import assert from 'node:assert/strict';
import { RESEND_COOLDOWN_SECONDS, resendLabel, resendWait } from '../src/resend-timer.mts';
import { needsRelationship, relationshipFields, roleSummary } from '../src/relationship.mts';
import { RESEND_COOLDOWN_MS } from '../server/challenge-policy.mts';

test('client resend countdown matches the server cooldown and rounds up', () => {
  assert.equal(RESEND_COOLDOWN_SECONDS * 1000, RESEND_COOLDOWN_MS);
  const start = 1_000_000;
  const allowedAt = start + RESEND_COOLDOWN_SECONDS * 1000;
  assert.equal(resendWait(allowedAt, start), 60);
  assert.equal(resendWait(allowedAt, start + 1), 60);
  assert.equal(resendWait(allowedAt, start + 59_001), 1);
  assert.equal(resendWait(allowedAt, allowedAt), 0);
  assert.equal(resendWait(allowedAt, allowedAt + 5000), 0);
  assert.equal(resendWait(0, start), 0);
  assert.equal(resendLabel(42), 'Resend code in 42s');
  assert.equal(resendLabel(0), 'Resend code');
});

test('relationship field is hidden and never sent for caregivers', () => {
  assert.equal(needsRelationship('CAREGIVER'), false);
  for (const role of ['FAMILY_MEMBER', 'CARE_RECIPIENT', 'PRIMARY_ADMIN'])
    assert.equal(needsRelationship(role), true, role);
  assert.deepEqual(relationshipFields('CAREGIVER', 'Daughter'), {});
  assert.deepEqual(relationshipFields('FAMILY_MEMBER', ' Daughter '), {
    relationLabel: 'Daughter',
  });
  assert.equal(roleSummary('Caregiver', 'CAREGIVER', 'Legacy label'), 'Caregiver');
  assert.equal(roleSummary('Family member', 'FAMILY_MEMBER', 'Son'), 'Family member · Son');
  assert.equal(roleSummary('Family member', 'FAMILY_MEMBER', undefined), 'Family member');
});
