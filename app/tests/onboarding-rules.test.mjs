import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONSENT_SCOPE,
  NOTICE_VERSION,
  authorityChoices,
  consentLine,
  creationBody,
  healthList,
  healthListProblem,
  healthRows,
  healthProblem,
  unknownHealth,
} from '../src/onboarding-rules.mts';
import {
  CONSENT_SCOPE as SERVER_SCOPE,
  NOTICE_VERSION as SERVER_NOTICE,
  consentInput,
  creationAuthorityTypes,
} from '../server/consent-rules.mts';
import { recipientAtCreation } from '../server/recipient-rules.mts';

const today = '2026-12-20';
const draft = (over = {}) => ({
  group: ' Fictional circle ',
  recipient: ' Fictional recipient ',
  timezone: 'Asia/Kolkata',
  health: unknownHealth,
  authority: 'SELF',
  ...over,
});

const row = (name, details = '') => ({ name, details });
test('typed lists keep unknown, none known and listed apart', () => {
  assert.equal(healthList('unknown', [row('ignored')]), null);
  assert.deepEqual(healthList('none', [row('ignored')]), []);
  assert.deepEqual(healthList('list', [row(' Penicillin ', ' Rash '), row(''), row(' Latex ')]), [
    { name: 'Penicillin', details: 'Rash' },
    { name: 'Latex' },
  ]);
  assert.equal(healthListProblem('unknown', []), '');
  assert.equal(healthListProblem('none', []), '');
  assert.equal(healthListProblem('list', [row('Latex', 'Hives')]), '');
  for (const bad of [
    [],
    [row('  ', ' ')],
    [row('', 'Reaction without an allergen')],
    [row('x'.repeat(201))],
    [row('Latex', 'x'.repeat(501))],
    Array(51).fill(row('a')),
  ])
    assert.notEqual(healthListProblem('list', bad), '');
});

test('stored entries become editable rows; nothing stored starts one blank row', () => {
  assert.deepEqual(healthRows(null), [row('')]);
  assert.deepEqual(healthRows([]), [row('')]);
  assert.deepEqual(healthRows([{ name: 'Peanuts', details: 'Itching' }, { name: 'Dust' }]), [
    row('Peanuts', 'Itching'),
    row('Dust'),
  ]);
});

test('step 2 can always be left unknown and reports the first problem otherwise', () => {
  assert.equal(healthProblem(unknownHealth, today), '');
  assert.match(healthProblem({ ...unknownHealth, dob: '2027-01-01' }, today), /future/);
  assert.match(healthProblem({ ...unknownHealth, allergyMode: 'list' }, today), /1–50 allergies/);
  assert.match(
    healthProblem({ ...unknownHealth, conditionMode: 'list' }, today),
    /1–50 conditions/,
  );
  assert.equal(
    healthProblem(
      { ...unknownHealth, dob: '1950-03-12', allergyMode: 'list', allergies: [row('Latex')] },
      today,
    ),
    '',
  );
});

test('a skipped step 2 sends the recipient name only (AC-09)', () => {
  assert.deepEqual(creationBody(draft()), {
    name: 'Fictional circle',
    timezone: 'Asia/Kolkata',
    recipient: { name: 'Fictional recipient' },
    consent: { authorityType: 'SELF', noticeVersion: 'synthetic-v1', scope: 'SYNTHETIC_TEST_ONLY' },
  });
});

test('entered details and the consent choice are sent as entered', () => {
  const body = creationBody(
    draft({
      authority: 'AUTHORIZED_REPRESENTATIVE',
      health: {
        dob: '1950-03-12',
        gender: 'FEMALE',
        bloodGroup: 'O+',
        allergyMode: 'none',
        allergies: [],
        conditionMode: 'list',
        conditions: [row('Fictional condition', 'Fictional details'), row('')],
      },
    }),
  );
  assert.deepEqual(body.recipient, {
    name: 'Fictional recipient',
    dob: '1950-03-12',
    gender: 'FEMALE',
    bloodGroup: 'O+',
    allergies: [],
    chronicConditions: [{ name: 'Fictional condition', details: 'Fictional details' }],
  });
  assert.equal(body.consent.authorityType, 'AUTHORIZED_REPRESENTATIVE');
});

test('the form and the server agree on consent and on what a new recipient stores', () => {
  assert.equal(NOTICE_VERSION, SERVER_NOTICE);
  assert.equal(CONSENT_SCOPE, SERVER_SCOPE);
  assert.deepEqual(
    authorityChoices.map((c) => c.value),
    creationAuthorityTypes,
  );
  for (const choice of authorityChoices) {
    const body = creationBody(draft({ authority: choice.value }));
    assert.equal(consentInput(body.consent), choice.value);
  }
  assert.deepEqual(recipientAtCreation(creationBody(draft()).recipient, today), {
    name: 'Fictional recipient',
    gender: 'UNKNOWN',
    bloodGroup: 'UNKNOWN',
    allergies: null,
    chronicConditions: null,
  });
});

test('the consent line names who, when, in what capacity and under which notice', () => {
  const members = [{ userId: 'a'.repeat(24), name: 'Fictional admin' }];
  const consent = {
    authorityType: 'AUTHORIZED_REPRESENTATIVE',
    noticeVersion: 'synthetic-v1',
    recordedAt: '2026-12-19T20:00:00.000Z',
    recordedBy: 'a'.repeat(24),
  };
  assert.equal(
    consentLine(consent, members, 'Asia/Kolkata'),
    'Consent recorded 20 Dec 2026 by Fictional admin, acting for the recipient with their agreement · notice synthetic-v1',
  );
  assert.equal(
    consentLine({ ...consent, authorityType: 'SELF' }, members, 'America/New_York'),
    'Consent recorded 19 Dec 2026 by Fictional admin, as the person receiving care · notice synthetic-v1',
  );
});

test('the consent line leaves out what is not known and never invents it', () => {
  const at = '2026-12-19T20:00:00.000Z';
  assert.equal(
    consentLine(
      { authorityType: 'SYNTHETIC_ONLY', recordedAt: at, recordedBy: null },
      [],
      'Asia/Kolkata',
    ),
    'Consent recorded 20 Dec 2026',
  );
  assert.equal(
    consentLine(
      { authorityType: 'SELF', recordedAt: at, recordedBy: 'b'.repeat(24) },
      [],
      'Not/AZone',
    ),
    'Consent recorded 19 Dec 2026, as the person receiving care',
  );
  assert.equal(consentLine(null, [], 'Asia/Kolkata'), '');
  assert.equal(consentLine(undefined, [], 'Asia/Kolkata'), '');
  assert.equal(consentLine({ authorityType: 'SELF', recordedAt: 'never' }, [], 'Asia/Kolkata'), '');
});
