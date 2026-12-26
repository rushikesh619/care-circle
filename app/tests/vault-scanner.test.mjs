import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acceptedScanFilter,
  acceptedScanStates,
  scanAccepted,
  scannerPolicy,
  scanStateFor,
} from '../server/vault-scanner.mts';
import { canReadDocument } from '../server/vault-rules.mts';

const pilot = { CARE_CIRCLE_STAGE: 'synthetic-atlas', VAULT_SCANNER: 'none' };

test('ClamAV is the default scanner policy', () => {
  assert.equal(scannerPolicy({}), 'clamav');
  assert.equal(scannerPolicy({ VAULT_SCANNER: '' }), 'clamav');
  assert.equal(
    scannerPolicy({ VAULT_SCANNER: 'clamav', CARE_CIRCLE_STAGE: 'synthetic-qa' }),
    'clamav',
  );
});

test('scanner can be disabled only for the hosted synthetic pilot stage', () => {
  assert.equal(scannerPolicy(pilot), 'none');
  for (const env of [
    { VAULT_SCANNER: 'none' },
    { VAULT_SCANNER: 'none', CARE_CIRCLE_STAGE: 'synthetic-qa' },
    { ...pilot, NODE_ENV: 'test' },
  ])
    assert.throws(() => scannerPolicy(env), /synthetic-atlas pilot stage/, JSON.stringify(env));
  for (const value of ['off', 'NONE', 'clamd', 'false'])
    assert.throws(() => scannerPolicy({ ...pilot, VAULT_SCANNER: value }), /clamav or none/, value);
});

test('unscanned files are recorded honestly and served only under the pilot policy', () => {
  assert.equal(scanStateFor('clamav'), 'CLEAN');
  assert.equal(scanStateFor('none'), 'NOT_SCANNED');
  assert.deepEqual(acceptedScanStates('clamav'), ['CLEAN']);
  assert.deepEqual(acceptedScanStates('none'), ['CLEAN', 'NOT_SCANNED']);
  assert.equal(scanAccepted('CLEAN', 'clamav'), true);
  assert.equal(scanAccepted('NOT_SCANNED', 'clamav'), false);
  assert.equal(scanAccepted('NOT_SCANNED', 'none'), true);
  for (const state of [undefined, null, '', 'INFECTED', 'PENDING'])
    assert.equal(scanAccepted(state, 'none'), false, String(state));
  assert.deepEqual(acceptedScanFilter('none'), { $in: ['CLEAN', 'NOT_SCANNED'] });
  assert.deepEqual(acceptedScanFilter('clamav'), { $in: ['CLEAN'] });
});

test('process default policy is ClamAV and keeps unscanned files hidden', () => {
  assert.equal(scanAccepted('CLEAN'), true);
  assert.equal(scanAccepted('NOT_SCANNED'), false);
  const doc = { scanState: 'NOT_SCANNED', isArchived: false, uploadedBy: 'u1' };
  assert.equal(canReadDocument('PRIMARY_ADMIN', 'u1', doc), false);
  assert.equal(canReadDocument('PRIMARY_ADMIN', 'u1', { ...doc, scanState: 'CLEAN' }), true);
});
