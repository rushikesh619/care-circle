import test from 'node:test';
import assert from 'node:assert/strict';
import { contactsProblem } from '../src/contact-rules.mts';
import { contactsInput } from '../server/group-rules.mts';

const contact = (change = {}) => ({
  name: 'Asha',
  category: 'FAMILY',
  phone: '+919876543210',
  priority: 1,
  ...change,
});

test('a contact problem names the contact and says what to change', () => {
  assert.equal(
    contactsProblem(
      [contact(), contact({ name: 'Ambi', category: 'AMBULANCE', phone: '112' })],
      true,
    ),
    'Contact 2 (Ambi): 112 is a public emergency number. Start the name with “Public”, for example “Public ambulance”.',
  );
  assert.match(
    contactsProblem([contact({ name: 'Public help', phone: '108' })], true),
    /^Contact 1 \(Public help\): 108 .* Set the category to AMBULANCE\.$/,
  );
  assert.equal(contactsProblem([contact({ name: '  ' })], true), 'Contact 1: Enter a name.');
  assert.equal(
    contactsProblem([contact({ otherPhones: ['+919876543210'] })], true),
    'Contact 1 (Asha): The same number is added twice.',
  );
  // An extra number left blank is not saved, so it is not a problem.
  assert.equal(contactsProblem([contact({ otherPhones: ['+91'] })], true), null);
  // The synthetic flow has the same public-number rule.
  assert.match(
    contactsProblem([contact({ name: 'Ambi', category: 'AMBULANCE', phone: '112' })], false),
    /Start the name with/,
  );
});

test('the form and the server agree on which contacts can be saved', () => {
  const before = process.env.APP_ENV;
  process.env.APP_ENV = 'stage';
  try {
    for (const change of [
      {},
      { name: ' ' },
      { phone: '+913221567890' },
      { phone: '112' },
      { phone: '112', category: 'AMBULANCE' },
      { phone: '112', category: 'AMBULANCE', name: 'Public ambulance' },
      { phone: '102', category: 'AMBULANCE', name: 'publicity' },
      { otherPhones: ['108'] },
      { otherPhones: ['+919876543210'] },
    ]) {
      const list = [contact(change)];
      let accepted = true;
      try {
        contactsInput(list);
      } catch {
        accepted = false;
      }
      assert.equal(contactsProblem(list, true) === null, accepted, JSON.stringify(change));
    }
  } finally {
    if (before === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = before;
  }
});
