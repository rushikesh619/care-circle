import test from 'node:test';
import assert from 'node:assert/strict';
import { assertPrivateBucket } from '../server/vault-storage.mts';

test('storage guard requires versioning and every public access block flag', () => {
  const safe = {
    BlockPublicAcls: true,
    IgnorePublicAcls: true,
    BlockPublicPolicy: true,
    RestrictPublicBuckets: true,
  };
  assert.doesNotThrow(() => assertPrivateBucket('Enabled', safe));
  for (const state of ['Suspended', undefined, ''])
    assert.throws(() => assertPrivateBucket(state, safe), /VAULT_BUCKET_UNSAFE/);
  for (const flag of Object.keys(safe))
    assert.throws(() => assertPrivateBucket('Enabled', { ...safe, [flag]: false }), /VAULT_BUCKET_UNSAFE/);
  assert.throws(() => assertPrivateBucket('Enabled', undefined), /VAULT_BUCKET_UNSAFE/);
});
