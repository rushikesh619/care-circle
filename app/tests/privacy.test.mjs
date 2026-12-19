import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { privacyCursor, readPrivacyCursor } from '../server/privacy.mts';
import { loadKeyring } from '../server/keys.mts';
import { dto, input } from '../server/contracts.mts';

test('privacy cursor is signed and scoped to the requesting account', () => {
  const row = { _id: new mongoose.Types.ObjectId(), requestedAt: new Date('2030-01-01T00:00:00Z') };
  const key = loadKeyring({ JWT_SECRET: 'fictional-privacy-test-secret-of-32-bytes-or-more' });
  const other = loadKeyring({ JWT_SECRET: 'fictional-privacy-other-secret-of-32-bytes-or-more' });
  const query = '[["status","PENDING"]]';
  const cursor = privacyCursor(key, 'owner', query, row);
  const decoded = readPrivacyCursor(key, 'owner', query, cursor);
  assert.equal(decoded.id.toHexString(), row._id.toHexString());
  assert.equal(+decoded.at, +row.requestedAt);
  assert.throws(() => readPrivacyCursor(key, 'other', query, cursor), /INVALID_CURSOR/);
  assert.throws(() => readPrivacyCursor(other, 'owner', query, cursor), /INVALID_CURSOR/);
  assert.throws(() => readPrivacyCursor(key, 'owner', query, cursor + 'x'), /INVALID_CURSOR/);
  // A cursor issued for one filter or sort cannot continue a different list.
  assert.throws(() => readPrivacyCursor(key, 'owner', '[]', cursor), /INVALID_CURSOR/);
});

test('privacy intake and projection reject staff fields and omit private internals', () => {
  assert.throws(
    () => input('/privacy-requests', 'post', { type: 'DELETE', status: 'RESOLVED' }),
    /INVALID_REQUEST/,
  );
  input('/privacy-requests', 'post', { type: 'WITHDRAW' });
  const row = {
    _id: new mongoose.Types.ObjectId(),
    requestedAt: new Date('2030-01-01T00:00:00Z'),
    type: 'DELETE',
    status: 'PENDING',
    version: 1,
    details: 'synthetic private description',
    requestHash: 'internal',
    userId: new mongoose.Types.ObjectId(),
  };
  assert.deepEqual(dto('PrivacyRequest', row), {
    id: row._id.toHexString(),
    requestedAt: row.requestedAt.toISOString(),
    type: 'DELETE',
    status: 'PENDING',
    version: 1,
  });
});
