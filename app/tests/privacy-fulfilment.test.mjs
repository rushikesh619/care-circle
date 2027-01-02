import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import {
  EXPORT_WINDOW_MS,
  exportRecord,
  exportState,
  exportUntil,
  leavingBlocked,
  nextStatus,
  ownedRecordFilters,
  resolutionKind,
} from '../server/privacy-fulfilment.mts';
import { maskEmail, parseCommand } from '../server/privacy-admin.mts';
import { exportFileName, exportView } from '../src/privacy-rules.mts';
import { dto, output } from '../server/contracts.mts';

const id = () => new mongoose.Types.ObjectId();

test('privacy request status transitions: review optional, terminal states final', () => {
  assert.equal(nextStatus('PENDING', 'review'), 'IN_REVIEW');
  assert.equal(nextStatus('PENDING', 'resolve'), 'RESOLVED');
  assert.equal(nextStatus('IN_REVIEW', 'resolve'), 'RESOLVED');
  assert.equal(nextStatus('PENDING', 'reject'), 'REJECTED');
  assert.equal(nextStatus('IN_REVIEW', 'reject'), 'REJECTED');
  assert.throws(() => nextStatus('IN_REVIEW', 'review'), /INVALID_TRANSITION/);
  for (const terminal of ['RESOLVED', 'REJECTED'])
    for (const action of ['review', 'resolve', 'reject'])
      assert.throws(() => nextStatus(terminal, action), /INVALID_TRANSITION/);
});

test('export window is 72 hours and only an open, resolved ACCESS/EXPORT request is ready', () => {
  const resolvedAt = new Date('2030-01-01T00:00:00Z');
  const until = exportUntil(resolvedAt);
  assert.equal(+until - +resolvedAt, EXPORT_WINDOW_MS);
  assert.equal(EXPORT_WINDOW_MS, 72 * 3600 * 1000);
  const base = { type: 'EXPORT', status: 'RESOLVED', exportAvailableUntil: until };
  assert.equal(exportState(base, new Date('2030-01-02T00:00:00Z')), 'READY');
  assert.equal(exportState(base, until), 'EXPIRED');
  assert.equal(exportState({ ...base, type: 'ACCESS' }, resolvedAt), 'READY');
  assert.equal(exportState({ ...base, status: 'IN_REVIEW' }, resolvedAt), 'NOT_READY');
  assert.equal(exportState({ ...base, type: 'DELETE' }, resolvedAt), 'NOT_READY');
  assert.equal(exportState({ type: 'EXPORT', status: 'RESOLVED' }, resolvedAt), 'NOT_READY');
  // The client reads the same states from the ISO string the API returns.
  const iso = until.toISOString();
  assert.equal(
    exportView({ type: 'ACCESS', status: 'RESOLVED', exportAvailableUntil: iso }, resolvedAt),
    'AVAILABLE',
  );
  assert.equal(
    exportView({ type: 'ACCESS', status: 'RESOLVED', exportAvailableUntil: iso }, until),
    'CLOSED',
  );
  assert.equal(exportView({ type: 'ACCESS', status: 'PENDING' }, resolvedAt), 'NONE');
  assert.equal(
    exportView({ type: 'RECTIFY', status: 'RESOLVED', exportAvailableUntil: iso }),
    'NONE',
  );
  assert.equal(exportFileName('abc'), 'carecircle-export-abc.json');
});

test('resolution kind follows the request type and whether a circle was named', () => {
  const g = id();
  assert.equal(resolutionKind({ type: 'ACCESS' }), 'EXPORT');
  assert.equal(resolutionKind({ type: 'EXPORT', groupId: g }), 'EXPORT');
  assert.equal(resolutionKind({ type: 'RECTIFY' }), 'RECTIFY');
  assert.equal(resolutionKind({ type: 'DELETE', groupId: g }), 'DELETE_ACCOUNT');
  assert.equal(resolutionKind({ type: 'WITHDRAW' }), 'DELETE_ACCOUNT');
  assert.equal(resolutionKind({ type: 'WITHDRAW', groupId: g }), 'WITHDRAW_CIRCLE');
});

test('an account may not leave a circle as its only admin while others remain', () => {
  const me = id(),
    other = id(),
    g = id();
  const member = (userId, role, removedAt = null) => ({
    _id: id(),
    groupId: g,
    userId,
    role,
    relationLabel: null,
    version: 1,
    removedAt,
  });
  assert.equal(leavingBlocked([member(me, 'PRIMARY_ADMIN'), member(other, 'CAREGIVER')], me), g);
  assert.equal(
    leavingBlocked([member(me, 'PRIMARY_ADMIN'), member(other, 'PRIMARY_ADMIN')], me),
    null,
  );
  assert.equal(leavingBlocked([member(me, 'PRIMARY_ADMIN')], me), null);
  assert.equal(leavingBlocked([member(me, 'FAMILY_MEMBER'), member(other, 'CAREGIVER')], me), null);
  // A member already removed does not count as remaining.
  assert.equal(
    leavingBlocked([member(me, 'PRIMARY_ADMIN'), member(other, 'CAREGIVER', new Date())], me),
    null,
  );
  assert.equal(leavingBlocked([member(other, 'PRIMARY_ADMIN')], me), null);
});

test('export projection never carries credential or integrity material', () => {
  const when = new Date('2030-01-01T00:00:00Z'),
    oid = id();
  const row = {
    _id: oid,
    tokenHash: 'x',
    tokenEncrypted: 'y',
    intendedIdentifierHash: 'z',
    intendedEmailEncrypted: 'e',
    mfaSecretEncrypted: 's',
    passwordHash: 'p',
    secretHash: 'q',
    requestHash: 'r',
    authFence: 3,
    isDeleted: false,
    __v: 0,
    createdAt: when,
    nested: { refreshToken: 'n', keep: [when, oid, { inner: 'ok', secret: 'no' }] },
    big: 10n,
    text: 'hello',
    missing: undefined,
    data: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    stored: new mongoose.mongo.Binary(Buffer.from([0xff, 0xd8, 0xff, 0xd9])),
  };
  assert.deepEqual(exportRecord(row), {
    id: oid.toHexString(),
    createdAt: when.toISOString(),
    nested: { keep: [when.toISOString(), oid.toHexString(), { inner: 'ok' }] },
    big: '10',
    text: 'hello',
    // Stored bytes, such as a profile picture, leave as base64 text.
    data: '/9j/2Q==',
    stored: '/9j/2Q==',
  });
  const user = id(),
    filters = ownedRecordFilters(user);
  for (const forbidden of ['users', 'refresh_tokens', 'mfa_enrollments', 'identity_challenges'])
    assert.ok(!(forbidden in filters), forbidden + ' must not be exported wholesale');
  assert.deepEqual(filters.privacy_requests, { userId: user });
  assert.deepEqual(filters.profile_pictures, { _id: user });
  assert.deepEqual(filters.tasks, { $or: [{ createdBy: user }, { assigneeId: user }] });
});

test('privacy request projection exposes resolution fields and hides internals', () => {
  const row = {
    _id: id(),
    userId: id(),
    requestedAt: new Date('2030-01-01T00:00:00Z'),
    type: 'EXPORT',
    status: 'RESOLVED',
    version: 2,
    requestKey: 'k',
    requestHash: 'h',
    resolvedAt: new Date('2030-01-02T00:00:00Z'),
    note: 'Prepared.',
    exportAvailableUntil: new Date('2030-01-05T00:00:00Z'),
    resolution: { kind: 'EXPORT' },
  };
  assert.deepEqual(dto('PrivacyRequest', row), {
    id: row._id.toHexString(),
    version: 2,
    type: 'EXPORT',
    status: 'RESOLVED',
    requestedAt: '2030-01-01T00:00:00.000Z',
    resolvedAt: '2030-01-02T00:00:00.000Z',
    note: 'Prepared.',
    exportAvailableUntil: '2030-01-05T00:00:00.000Z',
  });
  const exported = {
    requestId: row._id.toHexString(),
    exportedAt: '2030-01-03T00:00:00.000Z',
    availableUntil: '2030-01-05T00:00:00.000Z',
    account: {
      id: row.userId.toHexString(),
      name: 'Synthetic person',
      timezone: 'Asia/Kolkata',
      email: 'qa@example.test',
      emailVerifiedAt: null,
      mfaEnabled: true,
      createdAt: '2029-12-01T00:00:00.000Z',
    },
    circles: [
      {
        id: id().toHexString(),
        name: 'Circle',
        role: 'CAREGIVER',
        relationLabel: null,
        joinedAt: '2029-12-02T00:00:00.000Z',
        removedAt: null,
      },
    ],
    records: { tasks: [{ id: 'x', title: 'free-form domain fields pass through' }], sessions: [] },
    truncated: ['tasks'],
  };
  assert.equal(output('PrivacyExport', exported), exported);
  assert.throws(
    () => output('PrivacyExport', { ...exported, passwordHash: 'leak' }),
    /DEPENDENCY_UNAVAILABLE/,
  );
  assert.throws(
    () => output('PrivacyExport', { ...exported, account: { ...exported.account, extra: 1 } }),
    /DEPENDENCY_UNAVAILABLE/,
  );
});

test('operator command parsing accepts the documented forms and refuses the rest', () => {
  const rid = id().toHexString();
  assert.deepEqual(parseCommand(['list']), { action: 'list', limit: 50, dryRun: false });
  assert.deepEqual(parseCommand(['list', '--status', 'PENDING', '--limit', '5']), {
    action: 'list',
    status: 'PENDING',
    limit: 5,
    dryRun: false,
  });
  assert.deepEqual(parseCommand(['show', rid]), {
    action: 'show',
    id: rid,
    limit: 50,
    dryRun: false,
  });
  assert.deepEqual(parseCommand(['reject', rid, '--note', 'Duplicate request']), {
    action: 'reject',
    id: rid,
    note: 'Duplicate request',
    limit: 50,
    dryRun: false,
  });
  assert.deepEqual(parseCommand(['resolve', rid, '--name', 'New Name', '--dry-run']), {
    action: 'resolve',
    id: rid,
    name: 'New Name',
    limit: 50,
    dryRun: true,
  });
  assert.throws(() => parseCommand([]), /Usage/);
  assert.throws(() => parseCommand(['delete', rid]), /Usage/);
  assert.throws(() => parseCommand(['show', 'not-an-id']), /24-hex/);
  assert.throws(() => parseCommand(['show']), /24-hex/);
  assert.throws(() => parseCommand(['reject', rid]), /needs --note/);
  assert.throws(() => parseCommand(['review', rid, '--note', 'x']), /only with resolve or reject/);
  assert.throws(() => parseCommand(['review', rid, '--name', 'x']), /only with resolve/);
  assert.throws(() => parseCommand(['list', '--status', 'DONE']), /--status must be/);
  assert.throws(() => parseCommand(['list', '--limit', '0']), /--limit/);
  assert.throws(() => parseCommand(['list', '--note']), /needs a value/);
  assert.throws(() => parseCommand(['list', '--verbose']), /Unknown option/);
  assert.throws(() => parseCommand(['list', rid]), /takes no request id/);
  assert.equal(maskEmail('person@example.test'), 'p***@example.test');
  assert.equal(maskEmail(undefined), '(none)');
});
