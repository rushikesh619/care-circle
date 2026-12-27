import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activeMedicines,
  FIRST_TO_CALL,
  callList,
  emergencyRows,
  firstToCall,
  missingDetails,
  missingSummary,
  shareText,
  telHref,
} from '../src/emergency-rules.mts';

const contact = (name, category, phone, priority, extra = {}) => ({
  id: name,
  name,
  category,
  phone,
  priority,
  ...extra,
});

test('telHref: only complete Indian numbers and the public numbers become links', () => {
  assert.equal(telHref('+919876543210'), 'tel:+919876543210');
  // A landline is stored with spaces; the link carries none.
  assert.equal(telHref('+91 20 24567890'), 'tel:+912024567890');
  for (const n of ['112', '108', '102']) assert.equal(telHref(n), 'tel:' + n);
  // Reserved test numbers, drafts, other short codes and anything unrecognised stay text.
  for (const n of ['+12025550123', '+91987654321', '+915876543210', '100', '911', '', 'call me'])
    assert.equal(telHref(n), null, n);
  // Nothing typed into a number can add to the link.
  assert.equal(telHref('+919876543210,,123#'), null);
  assert.equal(telHref('112;ext=1'), null);
});

test('callList: ambulance first, then by saved priority, ties in saved order', () => {
  const list = callList([
    contact('Sister', 'FAMILY', '+919876543210', 2),
    contact('Dr Rao', 'DOCTOR', '+91 20 24567890', 1),
    contact('City ambulance', 'AMBULANCE', '108', 5),
    contact('Neighbour', 'FAMILY', '+919000000001', 2),
    contact('Second ambulance', 'AMBULANCE', '+919000000002', 1),
  ]);
  assert.deepEqual(
    list.map((c) => c.name),
    ['Second ambulance', 'City ambulance', 'Dr Rao', 'Sister', 'Neighbour'],
  );
  assert.deepEqual(
    list.map((c) => c.kind),
    ['Ambulance', 'Ambulance', 'Doctor', 'Family', 'Family'],
  );
  assert.deepEqual(list[2].numbers, [{ display: '020 2456 7890', href: 'tel:+912024567890' }]);
  assert.deepEqual(list[1].numbers, [{ display: '108', href: 'tel:108' }]);
});

test('callList: every number of a contact, once; 112 has its own button and is not repeated', () => {
  const list = callList([
    contact('Public emergency', 'AMBULANCE', '112', 1),
    contact('Public ambulance', 'AMBULANCE', '112', 2, { otherPhones: ['108', '108'] }),
    contact('Son', 'FAMILY', '+919876543210', 3, {
      otherPhones: ['+91 22 23456789', '+919876543210'],
      notes: '  Lives nearby ',
    }),
    contact('Old record', 'HOSPITAL', '+12025550123', 4),
  ]);
  assert.deepEqual(
    list.map((c) => [c.name, c.numbers.map((n) => n.display)]),
    [
      ['Public ambulance', ['108']],
      ['Son', ['+91 98765 43210', '022 2345 6789']],
      ['Old record', ['+12025550123']],
    ],
  );
  assert.equal(list[1].notes, 'Lives nearby');
  // A number that cannot be dialled as stored is shown without a link.
  assert.equal(list[2].numbers[0].href, null);
  assert.equal(list[2].kind, 'Hospital');
});

test('callList: no contacts, unknown kinds and missing ids are handled', () => {
  assert.deepEqual(callList(undefined), []);
  assert.deepEqual(callList([]), []);
  const [entry] = callList([{ name: 'Helper', category: 'NEW_KIND', phone: '102', priority: 1 }]);
  assert.equal(entry.kind, 'Contact');
  assert.equal(entry.key, 'contact-0');
  assert.equal(entry.notes, '');
});

test('activeMedicines: only medicines being taken, by name', () => {
  assert.deepEqual(
    activeMedicines([
      { name: ' metformin ', dosage: '500 mg ', instructions: ' After food', isActive: true },
      { name: 'Old tablet', dosage: '1', instructions: '', isActive: false },
      { name: 'Amlodipine', dosage: '5 mg', instructions: '', isActive: true },
    ]),
    [
      { name: 'Amlodipine', dosage: '5 mg', instructions: '' },
      { name: 'metformin', dosage: '500 mg', instructions: 'After food' },
    ],
  );
  assert.deepEqual(activeMedicines(undefined), []);
});

const empty = { recipient: {} };
const full = {
  recipient: {
    dob: '1950-03-04',
    gender: 'FEMALE',
    bloodGroup: 'B+',
    allergies: [{ name: 'Penicillin', details: 'Rash' }],
    chronicConditions: [],
  },
  preferredHospital: 'Ruby Hall Clinic, Pune',
  insurance: { provider: 'Star Health', policyNumber: 'P-123', tpaPhone: '+91 20 24567890' },
  emergencyContacts: [
    contact('Dr Rao', 'DOCTOR', '+91 20 24567890', 2),
    contact('Son', 'FAMILY', '+919876543210', 1),
  ],
};

test('missingDetails: what nobody has recorded, in the order of the view', () => {
  assert.deepEqual(missingDetails(empty, '2026-12-25'), [
    'Date of birth',
    'Gender',
    'Blood group',
    'Allergies',
    'Conditions',
    'Preferred hospital',
    'Doctor',
    'Insurance',
    'Emergency contacts',
  ]);
  // "None known" was stated by someone, so it is not missing.
  assert.deepEqual(missingDetails(full, '2026-12-25'), []);
  assert.deepEqual(
    missingDetails({ ...full, preferredHospital: ' ', emergencyContacts: [] }, '2026-12-25'),
    ['Preferred hospital', 'Doctor', 'Emergency contacts'],
  );
});

test('missingSummary: counts in words', () => {
  assert.equal(missingSummary(0), '');
  assert.equal(missingSummary(-2), '');
  assert.equal(missingSummary(1), '1 emergency detail is missing');
  assert.equal(missingSummary(4), '4 emergency details are missing');
});

test('emergencyRows: rows by label, with unknown values marked', () => {
  const rows = emergencyRows(full, '2026-12-25');
  assert.equal(rows['Blood group'].value, 'B+');
  assert.equal(rows['Conditions'].value, 'None known');
  assert.deepEqual(rows['Allergies'].entries, [{ name: 'Penicillin', details: 'Rash' }]);
  assert.equal(emergencyRows(empty, '2026-12-25')['Blood group'].known, false);
});

test('shareText: the recorded details as plain text, nothing invented', () => {
  const text = shareText({
    name: 'Kamala Devi',
    group: full,
    medicines: activeMedicines([
      { name: 'Metformin', dosage: '500 mg', instructions: 'After food', isActive: true },
      { name: 'Stopped', dosage: '1', instructions: '', isActive: false },
    ]),
    today: '2026-12-25',
    updated: '25 Dec 2026, 11:07 am',
  });
  assert.equal(
    text,
    [
      'Emergency details: Kamala Devi',
      'Date of birth: 4 Mar 1950 · 76 years',
      'Gender: Female',
      'Blood group: B+',
      'Allergies: Penicillin — Rash',
      'Conditions: None known',
      'Preferred hospital: Ruby Hall Clinic, Pune',
      'Doctor: Dr Rao · 020 2456 7890',
      'Insurance: Star Health · Policy P-123 · TPA 020 2456 7890',
      'Current medicines:',
      '- Metformin, 500 mg',
      'Emergency contacts:',
      '- Son (Family): +91 98765 43210',
      '- Dr Rao (Doctor): 020 2456 7890',
      'Last updated 25 Dec 2026, 11:07 am.',
    ].join('\n'),
  );
  const bare = shareText({
    name: 'A',
    group: empty,
    medicines: [],
    today: '2026-12-25',
    updated: 'now',
  });
  assert.match(bare, /Blood group: Unknown/);
  assert.match(bare, /Current medicines: none recorded/);
  assert.match(bare, /Emergency contacts: none recorded/);
});

test('firstToCall: the first two of the Emergency view’s order, each with its default number', () => {
  assert.equal(FIRST_TO_CALL, 2);
  const { first, total } = firstToCall([
    contact('Son', 'FAMILY', '+919876543210', 1, {
      otherPhones: ['+91 22 23456789', '+919000000009'],
      notes: 'Lives nearby',
    }),
    contact('Daughter', 'FAMILY', '+919000000001', 2),
    contact('City ambulance', 'AMBULANCE', '+919000000002', 3),
    contact('Dr Rao', 'DOCTOR', '+91 20 24567890', 4),
  ]);
  // Ambulance contacts come first wherever they were saved, then the others as saved.
  assert.equal(total, 4);
  assert.deepEqual(first, [
    {
      key: 'City ambulance',
      name: 'City ambulance',
      kind: 'Ambulance',
      notes: '',
      number: { display: '+91 90000 00002', href: 'tel:+919000000002' },
      moreNumbers: 0,
    },
    {
      key: 'Son',
      name: 'Son',
      kind: 'Family',
      notes: 'Lives nearby',
      number: { display: '+91 98765 43210', href: 'tel:+919876543210' },
      moreNumbers: 2,
    },
  ]);
});

test('firstToCall: the default is the number saved first; fewer contacts, fewer lines', () => {
  // The landline was made the default: it is the one on the button.
  const one = firstToCall([
    contact('Son', 'FAMILY', '+91 22 23456789', 1, { otherPhones: ['+919876543210'] }),
  ]);
  assert.equal(one.total, 1);
  assert.deepEqual(one.first[0].number, { display: '022 2345 6789', href: 'tel:+912223456789' });
  assert.equal(one.first[0].moreNumbers, 1);
  // A contact that holds only 112 is not listed: 112 has its own button in the Emergency view.
  assert.deepEqual(firstToCall([contact('Public emergency', 'AMBULANCE', '112', 1)]), {
    first: [],
    total: 0,
  });
  assert.deepEqual(firstToCall(undefined), { first: [], total: 0 });
  // A number that cannot be dialled as stored is still shown, as text.
  assert.equal(
    firstToCall([contact('Test', 'FAMILY', '+12025550123', 1)]).first[0].number.href,
    null,
  );
});
