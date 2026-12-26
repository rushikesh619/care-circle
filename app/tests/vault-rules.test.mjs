import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  canReadDocument,
  canBindTask,
  inspectBytes,
  validEvidence,
} from '../server/vault-rules.mjs';
const d = {
  scanState: 'CLEAN',
  uploadedBy: 'family',
  sharedWithCaregivers: false,
  isArchived: false,
};
test('private caregiver metadata denied, shared allowed only while active', () => {
  assert.equal(canReadDocument('CAREGIVER', 'cg', d), false);
  assert.equal(canReadDocument('CAREGIVER', 'cg', { ...d, sharedWithCaregivers: true }), true);
  assert.equal(
    canReadDocument(
      'CAREGIVER',
      'cg',
      { ...d, sharedWithCaregivers: true, isArchived: true },
      true,
    ),
    false,
  );
});
test('archive access admin or family uploader; quarantined or purged inaccessible', () => {
  const a = { ...d, isArchived: true };
  assert.equal(canReadDocument('FAMILY_MEMBER', 'family', a, true), true);
  assert.equal(canReadDocument('FAMILY_MEMBER', 'other', a, true), false);
  assert.equal(canReadDocument('PRIMARY_ADMIN', 'admin', a), false);
  assert.equal(
    canReadDocument('PRIMARY_ADMIN', 'admin', { ...d, purgedAt: new Date() }, true),
    false,
  );
  assert.equal(canReadDocument('PRIMARY_ADMIN', 'admin', { ...d, scanState: 'PENDING' }), false);
});
test('caregiver upload bound to current accepted assignment', () => {
  const t = {
    assigneeId: 'cg',
    assignmentVersion: 2,
    assignmentStatus: 'ACCEPTED',
    executionStatus: 'IN_PROGRESS',
  };
  assert.equal(canBindTask('CAREGIVER', 'cg', t, 2), true);
  assert.equal(canBindTask('CAREGIVER', 'cg', t, 1), false);
  assert.equal(canBindTask('CAREGIVER', 'other', t, 2), false);
});
test('exact size, hash and MIME signature required', () => {
  const b = Buffer.from('%PDF-1.7\n%%EOF\n'),
    x = {
      mimeType: 'application/pdf',
      sizeBytes: b.length,
      checksum: createHash('sha256').update(b).digest('hex'),
    };
  assert.doesNotThrow(() => inspectBytes(b, x));
  assert.throws(() => inspectBytes(b, { ...x, mimeType: 'image/png' }));
  assert.throws(() => inspectBytes(b, { ...x, checksum: '0'.repeat(64) }));
  assert.throws(() => inspectBytes(b, { ...x, sizeBytes: 1 }));
});
test('evidence must be clean, current-assignment, same-group and owned by assignee', () => {
  const t = { _id: 'task', groupId: 'group', assignmentVersion: 3 },
    doc = {
      ...d,
      groupId: 'group',
      linkedTaskId: 'task',
      assignmentVersion: 3,
      objectVersion: 'v1',
    };
  assert.equal(validEvidence(doc, t, 'family'), true);
  assert.equal(validEvidence(doc, t, 'other'), false);
  assert.equal(validEvidence({ ...doc, groupId: 'other' }, t, 'family'), false);
  assert.equal(validEvidence({ ...doc, assignmentVersion: 2 }, t, 'family'), false);
  assert.equal(validEvidence({ ...doc, isArchived: true }, t, 'family'), false);
});

test('document date may be today or earlier in the circle timezone, never later', async () => {
  const { documentDateInput } = await import('../server/vault-rules.mjs');
  assert.equal(documentDateInput('2026-12-25', '2026-12-25'), '2026-12-25');
  assert.equal(documentDateInput('2020-01-31', '2026-12-25'), '2020-01-31');
  for (const bad of ['2026-12-26', '2027-01-01', '2026-02-30', '25-12-2026', '', null, 20261225])
    assert.throws(() => documentDateInput(bad, '2026-12-25'), { status: 422 });
});
