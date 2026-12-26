import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONSENT_SCOPE,
  CREATION_STEPS,
  NOTICE_VERSION,
  authorityChoices,
  circleProblem,
  consentLine,
  creationBody,
  healthList,
  healthListProblem,
  healthRows,
  healthProblem,
  listModeHint,
  listModes,
  noticeSentences,
  unknownHealth,
} from '../src/onboarding-rules.mts';
import { wording } from '../src/app-mode.mts';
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

test('the wizard has three named steps, each with a short name for the progress line', () => {
  assert.deepEqual(
    CREATION_STEPS.map((step) => step.title),
    ['Circle and recipient', 'Health details (optional)', 'Consent'],
  );
  assert.deepEqual(
    CREATION_STEPS.map((step) => step.name),
    ['Circle', 'Health', 'Consent'],
  );
});

test('step 1 needs both names, and spaces alone are not a name', () => {
  assert.equal(circleProblem('Shinde family', 'Aai'), '');
  for (const [group, recipient] of [
    ['', ''],
    ['Shinde family', ''],
    ['', 'Aai'],
    ['   ', 'Aai'],
    ['Shinde family', ' \t '],
  ])
    assert.equal(
      circleProblem(group, recipient),
      'Enter a circle name and a recipient name.',
      JSON.stringify([group, recipient]),
    );
});

test('a health list has three answers, and each is the value the request rules read', () => {
  const modes = listModes('List them');
  assert.deepEqual(modes, [
    { value: 'unknown', label: 'Not sure' },
    { value: 'none', label: 'None known' },
    { value: 'list', label: 'List them' },
  ]);
  // The third label is the flow's own wording.
  assert.equal(listModes('Specify fictional details')[2].label, 'Specify fictional details');
  // The control starts on "Not sure", which sends nothing.
  assert.equal(unknownHealth.allergyMode, modes[0].value);
  assert.equal(healthList(modes[0].value, healthRows(null)), null);
  assert.deepEqual(healthList(modes[1].value, healthRows(null)), []);
  assert.deepEqual(healthList(modes[2].value, [{ name: ' Penicillin ', details: '' }]), [
    { name: 'Penicillin' },
  ]);
});

test('the line under the control says what the answer will mean', () => {
  assert.match(listModeHint('unknown', 'allergy'), /^Shown as “Unknown”/);
  assert.match(listModeHint('unknown', 'allergy'), /Nothing is guessed\.$/);
  assert.match(listModeHint('none', 'condition'), /^Shown as “None known”/);
  assert.match(listModeHint('none', 'condition'), /only if you are sure\.$/);
  assert.match(listModeHint('list', 'allergy'), /^List the allergies you know of\./);
  assert.match(listModeHint('list', 'condition'), /^List the conditions you know of\./);
  // An answer the control does not have reads as the safe one.
  assert.equal(listModeHint('', 'allergy'), listModeHint('unknown', 'allergy'));
});

test('a notice is shown sentence by sentence with none of its words changed', () => {
  for (const flow of ['real', 'synthetic']) {
    const notice = wording(flow).consentNotice,
      sentences = noticeSentences(notice);
    assert.equal(sentences.join(' '), notice, flow);
    assert.ok(sentences.length >= 3, flow);
    for (const sentence of sentences) assert.match(sentence, /^[A-Z].*\.$/, sentence);
    // Each is shown once: a repeated sentence would also clash as a list key.
    assert.equal(new Set(sentences).size, sentences.length, flow);
  }
  assert.deepEqual(noticeSentences('One.  Two is longer.\nThree.'), [
    'One.',
    'Two is longer.',
    'Three.',
  ]);
  assert.deepEqual(noticeSentences(''), []);
  assert.deepEqual(noticeSentences('No full stop'), ['No full stop']);
});

test('the real notice keeps its four statements', () => {
  const sentences = noticeSentences(wording('real').consentNotice);
  assert.equal(sentences.length, 4);
  assert.match(sentences[0], /^Ovi stores the name of the person receiving care/);
  assert.match(sentences[1], /according to their role\.$/);
  assert.match(sentences[2], /^Create a circle only if you are that person/);
  assert.match(sentences[3], /withdraw this consent from Privacy\.$/);
});
