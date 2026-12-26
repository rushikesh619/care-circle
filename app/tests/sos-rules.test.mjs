import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_AGE_YEARS,
  NONE_KNOWN,
  UNKNOWN,
  ageOn,
  dobProblem,
  earliestDob,
  sosRows,
  todayIn,
} from '../src/sos-rules.mts';
import { MAX_AGE_YEARS as SERVER_MAX_AGE_YEARS, dobInput } from '../server/recipient-rules.mts';

const today = '2026-12-20';
const empty = { recipient: { name: 'Fictional recipient' }, emergencyContacts: [] };
const byLabel = (rows) => Object.fromEntries(rows.map((r) => [r.label, r]));

test('today is taken in the circle timezone, with UTC for an unusable zone', () => {
  const now = new Date('2026-12-19T20:00:00.000Z');
  assert.equal(todayIn('Asia/Kolkata', now), '2026-12-20');
  assert.equal(todayIn('America/New_York', now), '2026-12-19');
  assert.equal(todayIn('Not/AZone', now), '2026-12-19');
});

test('age counts completed years only', () => {
  assert.equal(ageOn('1950-12-20', today), 76);
  assert.equal(ageOn('1950-12-21', today), 75);
  assert.equal(ageOn('2026-12-20', today), 0);
  assert.equal(ageOn('2024-02-29', '2025-02-28'), 0);
  assert.equal(ageOn('2024-02-29', '2025-03-01'), 1);
  for (const bad of [null, undefined, '', '2026-02-30', '2027-01-01', 19501220])
    assert.equal(ageOn(bad, today), null, String(bad));
});

test('the form and the server agree on the date of birth limits', () => {
  assert.equal(MAX_AGE_YEARS, SERVER_MAX_AGE_YEARS);
  assert.equal(earliestDob(today), '1896-12-20');
  assert.equal(dobProblem('', today), '');
  for (const ok of [today, earliestDob(today), '1950-03-12']) {
    assert.equal(dobProblem(ok, today), '');
    assert.equal(dobInput(ok, today), ok);
  }
  for (const bad of ['2026-12-21', '1896-12-19', '2026-02-30']) {
    assert.notEqual(dobProblem(bad, today), '');
    assert.throws(() => dobInput(bad, today), { code: 'VALIDATION_FAILED' });
  }
});

test('a profile with nothing recorded shows every field as Unknown (AC-09)', () => {
  const rows = sosRows(empty, today);
  assert.deepEqual(
    rows.map((r) => r.label),
    [
      'Date of birth',
      'Gender',
      'Blood group',
      'Allergies',
      'Conditions',
      'Preferred hospital',
      'Doctor',
      'Insurance',
    ],
  );
  for (const row of rows) assert.deepEqual([row.value, row.known], [UNKNOWN, false], row.label);
  const stored = sosRows(
    {
      recipient: {
        dob: null,
        gender: 'UNKNOWN',
        bloodGroup: 'UNKNOWN',
        allergies: null,
        chronicConditions: null,
      },
      preferredHospital: null,
      insurance: null,
    },
    today,
  );
  for (const row of stored) assert.deepEqual([row.value, row.known], [UNKNOWN, false], row.label);
});

test('none known is distinct from unknown', () => {
  const rows = byLabel(sosRows({ recipient: { allergies: [], chronicConditions: null } }, today));
  assert.deepEqual(rows.Allergies, { label: 'Allergies', value: NONE_KNOWN, known: true });
  assert.deepEqual(rows.Conditions, { label: 'Conditions', value: UNKNOWN, known: false });
});

test('recorded details are shown as entered', () => {
  const rows = byLabel(
    sosRows(
      {
        recipient: {
          dob: '1950-03-12',
          gender: 'FEMALE',
          bloodGroup: 'O+',
          allergies: [{ name: 'Penicillin', details: 'Rash and swelling' }, { name: 'Latex' }],
          chronicConditions: [{ name: 'Fictional condition', details: 'Since 2015' }],
        },
        preferredHospital: ' Fictional hospital ',
        insurance: {
          provider: 'Fictional insurer',
          policyNumber: 'TEST-001',
          tpaPhone: '+12025550142',
        },
        emergencyContacts: [
          { name: 'Fictional relative', category: 'FAMILY', phone: '+12025550101', priority: 1 },
          { name: 'Dr Second', category: 'DOCTOR', phone: '+12025550103', priority: 3 },
          { name: 'Dr First', category: 'DOCTOR', phone: '+12025550102', priority: 2 },
        ],
      },
      today,
    ),
  );
  assert.equal(rows['Date of birth'].value, '12 Mar 1950 · 76 years');
  assert.equal(rows.Gender.value, 'Female');
  assert.equal(rows['Blood group'].value, 'O+');
  assert.equal(rows.Allergies.value, 'Penicillin — Rash and swelling; Latex');
  assert.deepEqual(rows.Allergies.entries, [
    { name: 'Penicillin', details: 'Rash and swelling' },
    { name: 'Latex' },
  ]);
  assert.equal(rows.Conditions.value, 'Fictional condition — Since 2015');
  assert.equal(rows['Preferred hospital'].value, 'Fictional hospital');
  assert.equal(rows.Doctor.value, 'Dr First · +12025550102');
  assert.equal(rows.Insurance.value, 'Fictional insurer · Policy TEST-001 · TPA +12025550142');
  for (const row of Object.values(rows)) assert.equal(row.known, true, row.label);
});

test('partial and unusable values never produce a made-up value', () => {
  const rows = byLabel(
    sosRows(
      {
        recipient: { dob: '2026-02-30', gender: '', bloodGroup: undefined },
        preferredHospital: '   ',
        insurance: { tpaPhone: '+12025550142' },
        emergencyContacts: [
          { name: 'Fictional relative', category: 'FAMILY', phone: '+12025550101', priority: 1 },
        ],
      },
      today,
    ),
  );
  for (const label of ['Date of birth', 'Gender', 'Blood group', 'Preferred hospital', 'Doctor'])
    assert.equal(rows[label].value, UNKNOWN, label);
  assert.equal(rows.Insurance.value, 'TPA +12025550142');
  const baby = byLabel(sosRows({ recipient: { dob: '2025-12-20' } }, today));
  assert.equal(baby['Date of birth'].value, '20 Dec 2025 · 1 year');
  const future = byLabel(sosRows({ recipient: { dob: '2027-01-01' } }, today));
  assert.equal(future['Date of birth'].value, '1 Jan 2027');
});
