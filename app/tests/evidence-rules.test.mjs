import test from 'node:test';
import assert from 'node:assert/strict';
import {
  projectRecord,
  safeObjectKey,
  safeVersion,
  referenceStatus,
} from '../qa/evidence-rules.mjs';
const id = 'a'.repeat(24);
test('QA evidence projection excludes credentials and unknown nested fields', () => {
  const row = {
    _id: id,
    synthetic: true,
    version: 2,
    passwordHash: 'fictional hash',
    emailNormalized: 'fixture@example.test',
    refreshToken: 'secret',
    name: 'private',
    mfaSecret: 'secret',
    unknown: { token: 'secret' },
  };
  assert.deepEqual(projectRecord('users', row), { _id: id, synthetic: true, version: 2 });
  assert.throws(() => projectRecord('refresh_tokens', row), /not allowlisted/);
});
test('QA evidence projection sanitizes nested checklist and arbitrary metadata', () => {
  const row = {
    _id: id,
    groupId: id,
    version: 1,
    checklist: [
      {
        id,
        isDone: true,
        modifiedAt: new Date('2026-01-01T00:00:00Z'),
        label: 'private note',
        token: 'secret',
      },
    ],
    title: 'private',
    body: { secret: 'secret' },
  };
  assert.deepEqual(projectRecord('tasks', row), {
    _id: id,
    groupId: id,
    version: 1,
    checklist: [{ id, isDone: true, modifiedAt: '2026-01-01T00:00:00.000Z' }],
  });
  assert.deepEqual(
    projectRecord('audit_logs', {
      _id: id,
      action: 'TASK_UPDATED',
      metadata: { token: 'secret' },
      actorId: 'https://invalid',
    }),
    { _id: id, action: 'TASK_UPDATED' },
  );
});
test('QA evidence allows only generated object references', () => {
  assert.equal(safeObjectKey('validated/' + id), 'validated/' + id);
  assert.equal(safeObjectKey('staging/../../secret'), undefined);
  assert.equal(safeObjectKey('https://example.test/file'), undefined);
  assert.equal(safeVersion('a'.repeat(36)), 'a'.repeat(36));
  assert.equal(safeVersion('secret/token'), undefined);
});
test('QA evidence distinguishes verified purge and intentional missing archive from defects', () => {
  assert.equal(referenceStatus({ isArchived: true }, false, true), 'EXPECTED_MISSING_ARCHIVE');
  assert.equal(referenceStatus({ isArchived: true }, false, false), 'UNEXPECTED_MISSING');
  assert.equal(referenceStatus({ isArchived: false }, false, true), 'UNEXPECTED_MISSING');
  assert.equal(referenceStatus({ purgedAt: '2026-01-01' }, false, false), 'PURGED_OBJECT_ABSENT');
  assert.equal(referenceStatus({ purgedAt: '2026-01-01' }, true, false), 'PURGED_OBJECT_PRESENT');
  assert.equal(referenceStatus({ purgingAt: '2026-01-01' }, false, false), 'PURGE_INCOMPLETE');
  assert.equal(referenceStatus({}, true, false), 'PRESENT');
});
