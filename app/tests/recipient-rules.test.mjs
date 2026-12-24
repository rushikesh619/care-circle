import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_AGE_YEARS,
  dobInput,
  healthListInput,
  storedHealthList,
  groupWithHealthEntries,
  hospitalInput,
  insuranceInput,
  isCalendarDate,
  recipientPatch,
} from '../server/recipient-rules.mts';

const today = '2026-12-20';
const invalid = { status: 422, code: 'VALIDATION_FAILED' };
const stored = {
  name: 'Fictional recipient',
  gender: 'UNKNOWN',
  bloodGroup: 'UNKNOWN',
  allergies: null,
  chronicConditions: null,
};

test('calendar dates must exist and be written YYYY-MM-DD', () => {
  for (const ok of ['2024-02-29', '1950-01-01', '2026-12-20'])
    assert.equal(isCalendarDate(ok), true);
  for (const bad of [
    '2026-02-30',
    '2025-02-29',
    '2026-13-01',
    '2026-1-5',
    '0050-01-01x',
    '',
    20261220,
    null,
  ])
    assert.equal(isCalendarDate(bad), false, String(bad));
});

test('date of birth: unknown, today and the oldest allowed date are accepted', () => {
  assert.equal(dobInput(null, today), null);
  assert.equal(dobInput(today, today), today);
  assert.equal(dobInput('1950-03-12', today), '1950-03-12');
  assert.equal(dobInput(2026 - MAX_AGE_YEARS + '-12-20', today), '1896-12-20');
});

test('date of birth: future, too old, impossible and non-string values are rejected', () => {
  for (const bad of ['2026-12-21', '1896-12-19', '2026-02-30', '12/03/1950', '', 19500312, {}])
    assert.throws(() => dobInput(bad, today), invalid, String(bad));
  assert.throws(() => dobInput('1950-03-12', 'not-a-date'), invalid);
});

test('health lists keep unknown, none known and listed apart', () => {
  assert.equal(healthListInput(null), null);
  assert.deepEqual(healthListInput([]), []);
  assert.deepEqual(
    healthListInput([
      { name: '  Penicillin ', details: ' Rash ' },
      { name: 'Latex', details: '  ' },
      { name: 'penicillin', details: 'Repeated' },
    ]),
    [{ name: 'Penicillin', details: 'Rash' }, { name: 'Latex' }],
  );
});

test('stored lists read in the entry shape; strings saved before details are names', () => {
  assert.equal(storedHealthList(null), null);
  assert.equal(storedHealthList(undefined), undefined);
  assert.deepEqual(storedHealthList([]), []);
  assert.deepEqual(
    storedHealthList(['Peanut it causes itching', { name: 'Dust', details: 'Sneezing' }]),
    [{ name: 'Peanut it causes itching' }, { name: 'Dust', details: 'Sneezing' }],
  );
  const group = groupWithHealthEntries({
    name: 'Fictional circle',
    recipient: { name: 'Fictional recipient', allergies: ['Latex'], chronicConditions: null },
  });
  assert.deepEqual(group.recipient.allergies, [{ name: 'Latex' }]);
  assert.equal(group.recipient.chronicConditions, null);
});

test('health lists reject blanks, long entries, non-strings and more than 50 entries', () => {
  for (const bad of [
    [{ name: '' }],
    [{ name: '   ' }],
    [{ name: 'x'.repeat(201) }],
    [{ name: 'Latex', details: 'x'.repeat(501) }],
    [{ name: 'Latex', details: 7 }],
    [{ details: 'Reaction only' }],
    ['Latex'],
    [7],
    'Latex',
    {},
    Array(51).fill({ name: 'a' }),
  ])
    assert.throws(() => healthListInput(bad), invalid);
  assert.equal(
    healthListInput(Array.from({ length: 50 }, (_, i) => ({ name: 'item ' + i }))).length,
    50,
  );
  assert.equal(healthListInput([{ name: 'x'.repeat(200) }])[0].name.length, 200);
  assert.equal(healthListInput([{ name: 'a', details: 'x'.repeat(500) }])[0].details.length, 500);
});

test('a name-only edit keeps every stored field and never fabricates a value (AC-09)', () => {
  const next = recipientPatch(stored, { name: '  Fictional renamed ' }, today);
  assert.deepEqual(next, { ...stored, name: 'Fictional renamed', verifiedAt: null });
  assert.equal(Object.hasOwn(next, 'dob'), false);
});

test('supplied fields are saved and can be set back to unknown', () => {
  const filled = recipientPatch(
    stored,
    {
      name: 'Fictional recipient',
      dob: '1950-03-12',
      gender: 'FEMALE',
      bloodGroup: 'O+',
      allergies: [],
      chronicConditions: [{ name: ' Fictional condition ', details: ' Since 2015 ' }],
    },
    today,
  );
  assert.deepEqual(filled, {
    name: 'Fictional recipient',
    dob: '1950-03-12',
    gender: 'FEMALE',
    bloodGroup: 'O+',
    allergies: [],
    chronicConditions: [{ name: 'Fictional condition', details: 'Since 2015' }],
    verifiedAt: null,
  });
  const cleared = recipientPatch(
    filled,
    {
      name: 'Fictional recipient',
      dob: null,
      gender: 'UNKNOWN',
      bloodGroup: 'UNKNOWN',
      allergies: null,
    },
    today,
  );
  assert.equal(cleared.dob, null);
  assert.equal(cleared.gender, 'UNKNOWN');
  assert.equal(cleared.bloodGroup, 'UNKNOWN');
  assert.equal(cleared.allergies, null);
  assert.deepEqual(cleared.chronicConditions, [
    { name: 'Fictional condition', details: 'Since 2015' },
  ]);
});

test('an edit clears the review mark and a client cannot set it', () => {
  const reviewed = { ...stored, verifiedAt: new Date(), verifiedBy: 'u1' };
  assert.equal(recipientPatch(reviewed, { name: 'Fictional recipient' }, today).verifiedAt, null);
  for (const bad of [
    { name: 'Fictional recipient', verifiedAt: '2026-12-20T00:00:00.000Z' },
    { name: 'Fictional recipient', verifiedAt: null },
    { name: '   ' },
    {},
  ])
    assert.throws(() => recipientPatch(stored, bad, today), {
      status: 422,
      code: 'SYNTHETIC_DATA_ONLY',
    });
});

test('recipient edits reject non-objects and values outside the allowed sets', () => {
  for (const bad of [null, 'name', ['Fictional recipient']])
    assert.throws(() => recipientPatch(stored, bad, today), invalid);
  for (const field of [
    { gender: 'M' },
    { gender: 1 },
    { bloodGroup: 'C+' },
    { bloodGroup: null },
    { dob: '2027-01-01' },
  ])
    assert.throws(
      () => recipientPatch(stored, { name: 'Fictional recipient', ...field }, today),
      invalid,
    );
});

test('preferred hospital is trimmed and blank means unknown', () => {
  assert.equal(hospitalInput(null), null);
  assert.equal(hospitalInput('   '), null);
  assert.equal(hospitalInput('  Fictional hospital '), 'Fictional hospital');
  assert.throws(() => hospitalInput(5), invalid);
});

test('insurance drops blank fields and stores nothing as unknown', () => {
  assert.equal(insuranceInput(null), null);
  assert.equal(insuranceInput({}), null);
  assert.equal(insuranceInput({ provider: '  ', policyNumber: '' }), null);
  assert.deepEqual(
    insuranceInput({ provider: ' Fictional insurer ', policyNumber: ' TEST-001 ', tpaPhone: '' }),
    {
      provider: 'Fictional insurer',
      policyNumber: 'TEST-001',
    },
  );
  assert.deepEqual(insuranceInput({ tpaPhone: ' +12025550142 ' }), { tpaPhone: '+12025550142' });
});

test('insurance accepts only reserved fictional phone numbers and string fields', () => {
  for (const phone of ['+919876543210', '12025550142', '+120255502000'])
    assert.throws(() => insuranceInput({ tpaPhone: phone }), {
      status: 422,
      code: 'SYNTHETIC_PHONE_REQUIRED',
    });
  for (const bad of ['insurer', [], { provider: 5 }])
    assert.throws(() => insuranceInput(bad), invalid);
});
