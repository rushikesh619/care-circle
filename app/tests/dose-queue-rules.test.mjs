import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QUEUE_LIFETIME_MS,
  currentRecord,
  doseCommand,
  otherAccountQuestion,
  revokedNotice,
  entryForDose,
  expiredEntry,
  overlayLabel,
  queuedDose,
  replayFailure,
  replayOrder,
  reviewReason,
} from '../src/dose-queue-rules.mts';

const base = {
  key: '11111111-1111-4111-8111-111111111111',
  group: '000000000000000000000002',
  doseId: '000000000000000000000010',
  version: 3,
  body: { status: 'TAKEN', actedAt: '2026-12-19T08:00:00.000Z' },
  confirmedStatus: 'SCHEDULED',
  createdAt: Date.parse('2026-12-19T08:00:01.000Z'),
  state: 'PENDING',
};

test('a queued dose action is accepted only with exactly the expected fields', () => {
  assert.deepEqual(queuedDose(base), base);
  const skipped = {
    ...base,
    body: { status: 'SKIPPED', actedAt: base.body.actedAt, skipReason: 'Asleep' },
  };
  assert.deepEqual(queuedDose(skipped), skipped);
  const late = {
    ...base,
    confirmedStatus: 'MISSED',
    body: { ...base.body, lateReason: 'Phone was off', claimConflictAcknowledged: true },
  };
  assert.deepEqual(queuedDose(late), late);
  const review = { ...base, state: 'NEEDS_REVIEW', reason: 'DOSE_ALREADY_RESOLVED' };
  assert.deepEqual(queuedDose(review), review);
  for (const bad of [
    { ...base, extra: 1 },
    { ...base, key: 'not-a-uuid' },
    { ...base, group: 'x' },
    { ...base, doseId: '000000000000000000000010/claim' },
    { ...base, version: 0 },
    { ...base, version: 1.5 },
    { ...base, state: 'ACKNOWLEDGED' },
    { ...base, confirmedStatus: 'TAKEN' },
    { ...base, reason: 'lower case' },
    { ...base, body: { ...base.body, status: 'CANCELLED' } },
    { ...base, body: { ...base.body, actedAt: '19 Dec 2026' } },
    { ...base, body: { ...base.body, note: 'x' } },
    { ...base, body: { ...base.body, skipReason: 'not skipped' } },
    { ...base, body: { status: 'SKIPPED', actedAt: base.body.actedAt } },
    { ...base, body: { ...base.body, skipReason: '   ' } },
    { ...base, body: { ...base.body, claimConflictAcknowledged: false } },
    { ...base, confirmedStatus: 'MISSED' },
    null,
    [],
  ])
    assert.equal(queuedDose(bad), null, JSON.stringify(bad));
});

test('replay sends the original key, version and payload to the dose acknowledgement', () => {
  assert.deepEqual(doseCommand(base), {
    path: '/medication-logs/000000000000000000000010/ack',
    method: 'POST',
    body: { status: 'TAKEN', actedAt: '2026-12-19T08:00:00.000Z' },
    version: 3,
    key: base.key,
    group: base.group,
  });
});

test('one action per dose; replay is oldest first and skips actions under review', () => {
  const a = { ...base, createdAt: 30 },
    b = {
      ...base,
      key: '22222222-2222-4222-8222-222222222222',
      doseId: 'b'.repeat(24),
      createdAt: 10,
      state: 'SENDING',
    },
    c = {
      ...base,
      key: '33333333-3333-4333-8333-333333333333',
      doseId: 'c'.repeat(24),
      createdAt: 20,
      state: 'NEEDS_REVIEW',
    };
  assert.equal(entryForDose([a, b, c], c.doseId), c);
  assert.equal(entryForDose([a, b], c.doseId), undefined);
  assert.deepEqual(replayOrder([a, b, c]), [b, a]);
});

test('queued actions expire after seven days; a future time also needs review', () => {
  const now = base.createdAt;
  assert.equal(expiredEntry(base, now + QUEUE_LIFETIME_MS), false);
  assert.equal(expiredEntry(base, now + QUEUE_LIFETIME_MS + 1), true);
  assert.equal(expiredEntry({ ...base, createdAt: now + 600000 }, now), true);
});

test('connection, session and server trouble stop a replay; refusals go to review', () => {
  for (const s of [null, 401, 429, 500, 503]) assert.equal(replayFailure(s), 'stop', String(s));
  for (const s of [400, 403, 404, 409, 410, 422])
    assert.equal(replayFailure(s), 'review', String(s));
  assert.equal(replayFailure(403, 'MFA_REQUIRED'), 'stop');
  assert.equal(replayFailure(403, 'FORBIDDEN'), 'review');
});

test('lost access to the circle removes the action instead of keeping it for review (AC-05)', () => {
  assert.equal(replayFailure(403, 'NOT_GROUP_MEMBER'), 'revoked');
  assert.equal(replayFailure(403, 'CONSENT_REQUIRED'), 'revoked');
  assert.equal(replayFailure(409, 'NOT_GROUP_MEMBER'), 'review');
  assert.equal(
    revokedNotice(1),
    '1 offline dose action was removed without being recorded: you no longer have access to that care circle.',
  );
  assert.match(revokedNotice(3), /^3 offline dose actions were removed/);
});

test('another account on this device is asked about with counts only', () => {
  assert.match(otherAccountQuestion(1), /1 unsent offline dose action saved by another account/);
  assert.match(otherAccountQuestion(1), /delete it\?.*send it\.$/);
  assert.match(otherAccountQuestion(2), /2 unsent offline dose actions.*delete them\?/);
});

test('the current record of a refused dose names status, time and who recorded it', () => {
  const fmt = (iso) => iso.slice(11, 16);
  const names = (id) => (id === 'u1' ? 'Asha' : undefined);
  assert.equal(
    currentRecord(
      { status: 'TAKEN', actedAt: '2026-12-19T08:05:00.000Z', actedBy: 'u1' },
      names,
      fmt,
    ),
    'Current record: Taken at 08:05 by Asha.',
  );
  assert.equal(
    currentRecord(
      { status: 'SKIPPED', actedAt: '2026-12-19T08:05:00.000Z', actedBy: 'u9' },
      names,
      fmt,
    ),
    'Current record: Skipped at 08:05.',
  );
  assert.equal(currentRecord({ status: 'SCHEDULED' }, names, fmt), 'Current record: Scheduled.');
});

test('overlay and review wording', () => {
  assert.equal(overlayLabel(base), 'Taken — pending sync');
  assert.equal(
    overlayLabel({ ...base, body: { ...base.body, status: 'SKIPPED' }, state: 'NEEDS_REVIEW' }),
    'Skipped — needs review',
  );
  assert.equal(reviewReason('DOSE_ALREADY_RESOLVED'), 'Someone already recorded this dose.');
  assert.equal(reviewReason('NOT_GROUP_MEMBER'), 'You no longer have access to record this dose.');
  assert.equal(reviewReason('EXPIRED'), 'Not sent within seven days.');
  assert.match(reviewReason('SOMETHING_ELSE'), /SOMETHING_ELSE/);
  assert.match(reviewReason(undefined), /did not accept/);
});
