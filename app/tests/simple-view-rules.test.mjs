import assert from 'node:assert/strict';
import test from 'node:test';
import {
  choseFullApp,
  greeting,
  pageHeading,
  simpleLabels,
  simplePages,
  simpleViewFor,
  simpleViewKey,
} from '../src/simple-view-rules.mts';

test('only a care recipient gets the simple view', () => {
  assert.equal(simpleViewFor('CARE_RECIPIENT'), true);
  for (const role of ['PRIMARY_ADMIN', 'FAMILY_MEMBER', 'CAREGIVER', '', 'care_recipient'])
    assert.equal(simpleViewFor(role), false, role);
});

test('the simple menu: My day, Medicines, Family', () => {
  assert.deepEqual(
    simplePages.map((p) => simpleLabels[p]),
    ['My day', 'Medicines', 'Family'],
  );
  assert.deepEqual(simplePages, ['Overview', 'Medications', 'Team']);
});

test('page titles follow the view', () => {
  assert.equal(pageHeading('Overview', true), 'My day');
  assert.equal(pageHeading('Medications', true), 'Medicines');
  assert.equal(pageHeading('Team', true), 'Family');
  // A page outside the simple menu, reached by a link, keeps its own name.
  assert.equal(pageHeading('Handovers', true), 'Handovers');
  assert.equal(pageHeading('Overview', false), 'Today');
  assert.equal(pageHeading('Team', false), 'Team');
});

test('the choice of the full app is kept per person and circle, from record ids only', () => {
  const user = 'a'.repeat(24),
    circle = 'b'.repeat(24);
  assert.equal(simpleViewKey(user, circle), 'ovi.simple-view.v1:' + user + ':' + circle);
  assert.equal(simpleViewKey('', circle), '');
  assert.equal(simpleViewKey(user, 'not-an-id'), '');
  assert.equal(simpleViewKey(user + ':x', circle), '');
  assert.equal(choseFullApp('full'), true);
  for (const other of [null, undefined, '', 'simple', 'FULL', 'true'])
    assert.equal(choseFullApp(other), false);
});

test('the greeting follows the hour on the circle clock and uses the first name', () => {
  assert.equal(greeting(8, 'Aai'), 'Good morning, Aai');
  assert.equal(greeting(12, 'Sunita Shinde'), 'Good afternoon, Sunita');
  assert.equal(greeting(16, 'Aai'), 'Good afternoon, Aai');
  assert.equal(greeting(17, 'Aai'), 'Good evening, Aai');
  assert.equal(greeting(2, 'Aai'), 'Good evening, Aai');
  assert.equal(greeting(5, '  '), 'Good morning');
});
