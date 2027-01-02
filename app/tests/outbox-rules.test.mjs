import test from 'node:test';
import assert from 'node:assert/strict';
import { maySignal, retryDelay, maxOutboxAttempts } from '../server/outbox-rules.mts';
import { syncRevision } from '../src/sync-status.mts';

const admin = { userId: 'admin', role: 'PRIMARY_ADMIN' };
const caregiver = { userId: 'caregiver', role: 'CAREGIVER' };
const other = { userId: 'other', role: 'CAREGIVER' };
const task = { kind: 'TASK', task: { assigneeId: 'caregiver' } };

test('outbox refresh audiences never reveal another caregiver task or restricted invite', () => {
  assert.equal(maySignal(admin, task, 'TASK_UPDATED'), true);
  assert.equal(maySignal(caregiver, task, 'TASK_UPDATED'), true);
  assert.equal(maySignal(other, task, 'TASK_UPDATED'), false);
  assert.equal(maySignal(admin, task, 'TASK_REMINDER_2H'), false);
  assert.equal(maySignal(caregiver, task, 'TASK_REMINDER_2H'), true);
  assert.equal(maySignal(caregiver, task, 'TASK_SLA_ESCALATED'), false);
  assert.equal(maySignal(admin, task, 'TASK_SLA_ESCALATED'), true);
  assert.equal(maySignal(caregiver, task, 'TASK_OVERDUE'), true);
  assert.equal(maySignal(caregiver, { kind: 'INVITE' }, 'INVITE_UPDATED'), false);
  assert.equal(maySignal(admin, { kind: 'INVITE' }, 'INVITE_UPDATED'), true);
});

test('private document and missed-dose signal audiences remain restricted', () => {
  const document = { uploadedBy: 'admin', scanState: 'CLEAN', sharedWithCaregivers: false };
  assert.equal(maySignal(caregiver, { kind: 'DOCUMENT', document }, 'DOCUMENT_UPLOADED'), false);
  assert.equal(maySignal(admin, { kind: 'DOCUMENT', document }, 'DOCUMENT_UPLOADED'), true);
  assert.equal(maySignal(caregiver, { kind: 'DOSE' }, 'DOSE_MISSED_ALERT'), false);
  assert.equal(maySignal(caregiver, { kind: 'DOSE' }, 'DOSE_REMINDER'), true);
  assert.equal(
    maySignal({ userId: 'x', role: 'UNKNOWN' }, { kind: 'GROUP' }, 'GROUP_CREATED'),
    false,
  );
});

test('outbox retries are bounded and revision parser rejects malformed values', () => {
  assert.equal(maxOutboxAttempts, 8);
  assert.equal(retryDelay(1), 1000);
  assert.equal(retryDelay(2), 2000);
  assert.equal(retryDelay(99), 300000);
  assert.equal(syncRevision({ revision: null, membershipVersion: 1 }), '1:');
  const revision = '11111111-1111-4111-8111-111111111111';
  assert.equal(syncRevision({ revision, membershipVersion: 2 }), '2:' + revision);
  assert.throws(() => syncRevision({ revision: 'secret', membershipVersion: 1 }));
  assert.throws(() => syncRevision({ revision, membershipVersion: 0 }));
  assert.throws(() => syncRevision(null));
});
