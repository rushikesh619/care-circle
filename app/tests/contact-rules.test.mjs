import test from 'node:test';
import assert from 'node:assert/strict';
import { contactsProblem, moveContact, withDefaultNumber } from '../src/contact-rules.mts';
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

test('moveContact: one place up or down; the ends and unknown places change nothing', () => {
  const list = ['Ambulance', 'Son', 'Daughter', 'Doctor'];
  assert.deepEqual(moveContact(list, 2, -1), ['Ambulance', 'Daughter', 'Son', 'Doctor']);
  assert.deepEqual(moveContact(list, 0, 1), ['Son', 'Ambulance', 'Daughter', 'Doctor']);
  assert.deepEqual(moveContact(list, 0, -1), list);
  assert.deepEqual(moveContact(list, 3, 1), list);
  assert.deepEqual(moveContact(list, 7, -1), list);
  assert.deepEqual(moveContact([], 0, 1), []);
  // The list given is left as it was.
  assert.deepEqual(list, ['Ambulance', 'Son', 'Daughter', 'Doctor']);
});

test('withDefaultNumber: the chosen number and the default change places', () => {
  const son = contact({ otherPhones: ['+91 20 24567890', '+919000000001'] });
  const landline = withDefaultNumber(son, 0);
  assert.equal(landline.phone, '+91 20 24567890');
  assert.deepEqual(landline.otherPhones, ['+919876543210', '+919000000001']);
  const second = withDefaultNumber(son, 1);
  assert.equal(second.phone, '+919000000001');
  assert.deepEqual(second.otherPhones, ['+91 20 24567890', '+919876543210']);
  // Everything else about the contact is kept, and the contact given is not changed.
  assert.equal(second.name, 'Asha');
  assert.equal(son.phone, '+919876543210');
  // Choosing twice comes back to the start.
  assert.deepEqual(withDefaultNumber(landline, 0), son);
  // A blank extra number (a field just added) or one that is not there cannot be the default.
  const draft = contact({ otherPhones: ['+91'] });
  assert.equal(withDefaultNumber(draft, 0), draft);
  assert.equal(withDefaultNumber(son, 5), son);
  assert.equal(withDefaultNumber(contact(), 0).phone, '+919876543210');
  // What comes out can be saved: the form's check and the server's own both accept it.
  assert.equal(contactsProblem([second], true), null);
  const before = process.env.APP_ENV;
  process.env.APP_ENV = 'stage';
  try {
    assert.doesNotThrow(() => contactsInput([second]));
  } finally {
    if (before === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = before;
  }
});
