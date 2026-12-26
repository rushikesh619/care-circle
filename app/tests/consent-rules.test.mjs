import test from 'node:test';
import assert from 'node:assert/strict';
import { consentInput, consentSummary } from '../server/consent-rules.mts';
import { recipientAtCreation } from '../server/recipient-rules.mts';

const required = { status: 422, code: 'CONSENT_REQUIRED' };
const valid = {
  authorityType: 'SELF',
  noticeVersion: 'synthetic-v1',
  scope: 'SYNTHETIC_TEST_ONLY',
};
const today = '2026-12-20';

test('creation accepts consent from the recipient or from someone acting for them', () => {
  assert.equal(consentInput(valid), 'SELF');
  assert.equal(
    consentInput({ ...valid, authorityType: 'AUTHORIZED_REPRESENTATIVE' }),
    'AUTHORIZED_REPRESENTATIVE',
  );
});

test('creation refuses reviewed authority, evidence, other notices and malformed consent', () => {
  for (const bad of [
    { ...valid, authorityType: 'OTHER_REVIEWED' },
    { ...valid, authorityType: 'SYNTHETIC_ONLY' },
    { ...valid, authorityType: 5 },
    { ...valid, authorityRef: 'fictional-reference' },
    { ...valid, noticeVersion: 'v2' },
    { ...valid, scope: 'ALL_DATA' },
    { noticeVersion: 'synthetic-v1', scope: 'SYNTHETIC_TEST_ONLY' },
    {},
    null,
    undefined,
    'SELF',
    [valid],
  ])
    assert.throws(() => consentInput(bad), required, JSON.stringify(bad));
});

test('the summary shows type, notice, time and recorder and nothing else', () => {
  const recordedAt = new Date('2026-12-19T20:00:00.000Z');
  const hex = 'ABCDEF0123456789abcdef01';
  assert.deepEqual(
    consentSummary({
      _id: 'x',
      groupId: 'y',
      authorityType: 'AUTHORIZED_REPRESENTATIVE',
      authorityRefEncrypted: 'secret',
      noticeVersion: 'synthetic-v1',
      scope: 'SYNTHETIC_TEST_ONLY',
      recordedAt,
      recordedBy: { toHexString: () => hex },
    }),
    {
      authorityType: 'AUTHORIZED_REPRESENTATIVE',
      noticeVersion: 'synthetic-v1',
      recordedAt: '2026-12-19T20:00:00.000Z',
      recordedBy: hex.toLowerCase(),
    },
  );
  assert.equal(
    consentSummary({ authorityType: 'SELF', recordedAt, recordedBy: hex }).recordedBy,
    hex.toLowerCase(),
  );
});

test('seeded and incomplete records are summarised without invented values', () => {
  const recordedAt = new Date('2026-12-19T20:00:00.000Z');
  assert.deepEqual(
    consentSummary({ authorityType: 'SYNTHETIC_ONLY', noticeVersion: 'test', recordedAt }),
    {
      authorityType: 'SYNTHETIC_ONLY',
      noticeVersion: 'test',
      recordedAt: '2026-12-19T20:00:00.000Z',
      recordedBy: null,
    },
  );
  const bare = consentSummary({
    authorityType: 'SELF',
    noticeVersion: 'x'.repeat(41),
    recordedAt,
    recordedBy: 'not-an-id',
  });
  assert.deepEqual(bare, {
    authorityType: 'SELF',
    recordedAt: '2026-12-19T20:00:00.000Z',
    recordedBy: null,
  });
  for (const unusable of [
    null,
    undefined,
    {},
    { authorityType: 'SELF' },
    { authorityType: 'SELF', recordedAt: '2026-12-19' },
    { authorityType: 'SELF', recordedAt: new Date('nope') },
    { authorityType: '', recordedAt },
    { authorityType: 'x'.repeat(41), recordedAt },
    { recordedAt },
  ])
    assert.equal(consentSummary(unusable), null);
});

test('a new recipient stores skipped details as unknown and entered details as given', () => {
  assert.deepEqual(recipientAtCreation({ name: ' Fictional recipient ' }, today), {
    name: 'Fictional recipient',
    gender: 'UNKNOWN',
    bloodGroup: 'UNKNOWN',
    allergies: null,
    chronicConditions: null,
  });
  assert.deepEqual(
    recipientAtCreation(
      {
        name: 'Fictional recipient',
        dob: '1950-03-12',
        gender: 'MALE',
        bloodGroup: 'B-',
        allergies: [],
        chronicConditions: [{ name: 'Fictional condition', details: 'Fictional details' }],
      },
      today,
    ),
    {
      name: 'Fictional recipient',
      dob: '1950-03-12',
      gender: 'MALE',
      bloodGroup: 'B-',
      allergies: [],
      chronicConditions: [{ name: 'Fictional condition', details: 'Fictional details' }],
    },
  );
});

test('a new recipient rejects a review mark, a blank name and invalid details', () => {
  for (const bad of [{ name: 'Fictional recipient', verifiedAt: null }, { name: ' ' }])
    assert.throws(() => recipientAtCreation(bad, today), {
      status: 422,
      code: 'SYNTHETIC_DATA_ONLY',
    });
  for (const bad of [{ dob: '2027-01-01' }, { gender: 'X' }, { allergies: [''] }])
    assert.throws(() => recipientAtCreation({ name: 'Fictional recipient', ...bad }, today), {
      status: 422,
      code: 'VALIDATION_FAILED',
    });
});
