import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CARD_REFRESH_MS,
  cardFromSnapshot,
  cardNeedsSave,
  cardSettingOn,
  cardStays,
  detailsFromSnapshot,
  formatSynced,
  parseCard,
  signedOutNotice,
} from '../src/emergency-card-rules.mts';

const userId = '0000000000000000000000a1',
  groupId = '0000000000000000000000b2';
const snapshot = () => ({
  snapshotId: '11111111-1111-4111-8111-111111111111',
  serverTime: '2026-12-25T05:37:00Z',
  truncated: false,
  group: {
    id: groupId,
    version: 7,
    membershipVersion: 3,
    name: 'Home circle',
    timezone: 'Asia/Kolkata',
    role: 'FAMILY_MEMBER',
    updatedAt: '2026-12-20T00:00:00Z',
    recipient: {
      name: 'Kamala Devi',
      dob: '1950-03-04',
      gender: 'FEMALE',
      bloodGroup: 'B+',
      allergies: [{ name: 'Penicillin', details: 'Rash' }],
      chronicConditions: [],
      verifiedAt: '2026-12-01T00:00:00Z',
    },
    emergencyContacts: [
      {
        id: '0000000000000000000000c3',
        name: 'Asha',
        category: 'FAMILY',
        phone: '+919876543210',
        otherPhones: ['+91 20 24567890'],
        notes: 'Daughter',
        priority: 1,
        verifiedAt: '2026-12-02T00:00:00Z',
      },
      {
        id: '0000000000000000000000c4',
        name: 'Ambulance',
        category: 'AMBULANCE',
        phone: '108',
        priority: 2,
      },
    ],
    preferredHospital: 'Ruby Hall Clinic, Pune',
    insurance: { provider: 'Star Health', policyNumber: 'P-1', tpaPhone: '+91 22 23456789' },
  },
  tasks: [{ id: 't1', title: 'Private handover' }],
  doseLogs: [{ id: 'd1', medicationName: 'Metformin' }],
  members: [{ userId, name: 'Rushikesh', role: 'FAMILY_MEMBER', version: 1 }],
  medications: [
    {
      id: 'm1',
      name: 'Metformin',
      dosage: '500 mg',
      instructions: 'After food',
      isActive: true,
      source: 'Dr Rao',
    },
    {
      id: 'm2',
      name: 'Stopped',
      dosage: '1',
      instructions: 'x',
      isActive: false,
      source: 'Dr Rao',
    },
  ],
});

test('a card holds the emergency details and nothing else from the snapshot', () => {
  const card = cardFromSnapshot(userId, snapshot());
  assert.deepEqual(card, {
    v: 1,
    userId,
    groupId,
    group: {
      timezone: 'Asia/Kolkata',
      recipient: {
        name: 'Kamala Devi',
        dob: '1950-03-04',
        gender: 'FEMALE',
        bloodGroup: 'B+',
        allergies: [{ name: 'Penicillin', details: 'Rash' }],
        chronicConditions: [],
      },
      emergencyContacts: [
        {
          name: 'Asha',
          category: 'FAMILY',
          phone: '+919876543210',
          otherPhones: ['+91 20 24567890'],
          notes: 'Daughter',
          priority: 1,
        },
        { name: 'Ambulance', category: 'AMBULANCE', phone: '108', priority: 2 },
      ],
      preferredHospital: 'Ruby Hall Clinic, Pune',
      insurance: { provider: 'Star Health', policyNumber: 'P-1', tpaPhone: '+91 22 23456789' },
    },
    medicines: [{ name: 'Metformin', dosage: '500 mg', instructions: 'After food' }],
    syncedAt: '2026-12-25T05:37:00Z',
  });
  // No task, dose, member, role, version, circle name or record id is carried along.
  const stored = JSON.stringify(card);
  for (const absent of [
    'Private handover',
    'Rushikesh',
    'FAMILY_MEMBER',
    'Home circle',
    'c3',
    'Stopped',
    'verifiedAt',
    'Dr Rao',
  ])
    assert.equal(stored.includes(absent), false, absent);
  // What it builds is accepted back by its own check.
  assert.deepEqual(parseCard(JSON.parse(stored)), card);
});

test('never-recorded values stay unknown; "none" stays an answer', () => {
  const snap = snapshot();
  snap.group.recipient = { name: 'A', allergies: null, chronicConditions: [] };
  snap.group.emergencyContacts = [];
  delete snap.group.preferredHospital;
  delete snap.group.insurance;
  snap.medications = [];
  const { group, medicines } = detailsFromSnapshot(snap);
  assert.deepEqual(group.recipient, {
    name: 'A',
    dob: null,
    allergies: null,
    chronicConditions: [],
  });
  assert.equal(group.preferredHospital, null);
  assert.equal(group.insurance, null);
  assert.deepEqual(group.emergencyContacts, []);
  assert.deepEqual(medicines, []);
  assert.ok(parseCard(cardFromSnapshot(userId, snap)));
});

test('a card needs an account and a circle', () => {
  assert.equal(cardFromSnapshot('', snapshot()), null);
  assert.equal(cardFromSnapshot('not-an-id', snapshot()), null);
  const snap = snapshot();
  snap.group.id = 'x';
  assert.equal(cardFromSnapshot(userId, snap), null);
});

test('parseCard refuses anything that is not exactly a card', () => {
  const good = () => JSON.parse(JSON.stringify(cardFromSnapshot(userId, snapshot())));
  assert.ok(parseCard(good()));
  const broken = [
    null,
    'text',
    [],
    {},
    { ...good(), v: 2 },
    { ...good(), userId: 'zz' },
    { ...good(), groupId: 5 },
    { ...good(), syncedAt: 'yesterday' },
    { ...good(), medicines: 'none' },
    { ...good(), medicines: [{ name: 'A', dosage: 5, instructions: '' }] },
    { ...good(), group: null },
    { ...good(), group: { ...good().group, timezone: 7 } },
    { ...good(), group: { ...good().group, recipient: { name: '' } } },
    { ...good(), group: { ...good().group, emergencyContacts: [{ name: 'A' }] } },
    { ...good(), group: { ...good().group, emergencyContacts: 'x' } },
    { ...good(), group: { ...good().group, preferredHospital: 9 } },
    { ...good(), group: { ...good().group, insurance: 'Star' } },
    {
      ...good(),
      group: { ...good().group, recipient: { name: 'A', allergies: [{ details: 'no name' }] } },
    },
    // Oversized text is refused, not shortened.
    { ...good(), group: { ...good().group, preferredHospital: 'h'.repeat(501) } },
    {
      ...good(),
      group: {
        ...good().group,
        emergencyContacts: [{ name: 'A', category: 'FAMILY', phone: '1'.repeat(33), priority: 1 }],
      },
    },
  ];
  for (const [i, value] of broken.entries()) assert.equal(parseCard(value), null, 'case ' + i);
});

test('the largest record the API accepts is still a valid card', () => {
  const snap = snapshot();
  const entry = { name: 'n'.repeat(200), details: 'd'.repeat(500) };
  snap.group.recipient = {
    name: 'r'.repeat(200),
    dob: '1950-03-04',
    gender: 'UNKNOWN',
    bloodGroup: 'UNKNOWN',
    allergies: Array(50).fill(entry),
    chronicConditions: Array(50).fill(entry),
  };
  snap.group.timezone = 'z'.repeat(100);
  snap.group.emergencyContacts = Array.from({ length: 50 }, (_, i) => ({
    id: String(i).padStart(24, '0'),
    name: 'c'.repeat(200),
    category: 'INSURANCE',
    phone: '1'.repeat(32),
    otherPhones: Array(4).fill('2'.repeat(32)),
    notes: 'x'.repeat(500),
    priority: 50,
  }));
  snap.group.preferredHospital = 'h'.repeat(200);
  snap.group.insurance = {
    provider: 'p'.repeat(200),
    policyNumber: 'n'.repeat(100),
    tpaPhone: '3'.repeat(32),
  };
  snap.medications = Array.from({ length: 500 }, (_, i) => ({
    id: String(i),
    name: 'm'.repeat(200),
    dosage: 'd'.repeat(200),
    instructions: 'i'.repeat(2000),
    isActive: true,
  }));
  const card = cardFromSnapshot(userId, snap);
  assert.equal(card.medicines.length, 500);
  assert.ok(parseCard(JSON.parse(JSON.stringify(card))));
});

test('cardNeedsSave: changed details at once, unchanged ones every ten minutes', () => {
  const saved = cardFromSnapshot(userId, snapshot());
  const later = (ms) => ({
    ...saved,
    syncedAt: new Date(Date.parse(saved.syncedAt) + ms).toISOString(),
  });
  assert.equal(cardNeedsSave(null, saved), true);
  assert.equal(cardNeedsSave(undefined, saved), true);
  assert.equal(cardNeedsSave(saved, later(30000)), false);
  assert.equal(cardNeedsSave(saved, later(CARD_REFRESH_MS - 1)), false);
  assert.equal(cardNeedsSave(saved, later(CARD_REFRESH_MS)), true);
  const changed = later(30000);
  changed.group = { ...changed.group, preferredHospital: 'Another hospital' };
  assert.equal(cardNeedsSave(saved, changed), true);
  const medicine = later(30000);
  medicine.medicines = [];
  assert.equal(cardNeedsSave(saved, medicine), true);
  // An older snapshot (another tab that has not caught up) never replaces a newer card.
  const older = later(-60000);
  older.medicines = [];
  assert.equal(cardNeedsSave(saved, older), false);
  // Another circle or account is a different card.
  assert.equal(cardNeedsSave(saved, { ...later(1), groupId: '0000000000000000000000ff' }), true);
  assert.equal(cardNeedsSave(saved, { ...later(1), userId: '0000000000000000000000ee' }), true);
});

test('the device setting is on unless switched off', () => {
  assert.equal(cardSettingOn(null), true);
  assert.equal(cardSettingOn('on'), true);
  assert.equal(cardSettingOn(''), true);
  assert.equal(cardSettingOn('off'), false);
});

test('cardStays: only this account, only circles it still belongs to', () => {
  const card = { userId, groupId };
  assert.equal(cardStays(card, userId, [groupId, 'other']), true);
  assert.equal(cardStays(card, userId, ['other']), false);
  assert.equal(cardStays(card, userId, []), false);
  // Before the circles are known, every card of this account stays.
  assert.equal(cardStays(card, userId), true);
  assert.equal(cardStays(card, '0000000000000000000000ee'), false);
  assert.equal(cardStays(card, '0000000000000000000000ee', [groupId]), false);
});

test("formatSynced: in the circle's time zone, with a fallback", () => {
  assert.match(formatSynced('2026-12-25T05:37:00Z', 'Asia/Kolkata'), /25 Dec 2026, 11:07\s?am/i);
  assert.match(formatSynced('2026-12-25T05:37:00Z', 'Not/AZone'), /25 Dec 2026, 11:07\s?am/i);
  assert.equal(formatSynced('nonsense', 'Asia/Kolkata'), 'at an unknown time');
});

test('signedOutNotice: says why the person is not signed in, and that the saved details open', () => {
  const offline = signedOutNotice(true, false),
    expired = signedOutNotice(false, true),
    unchecked = signedOutNotice(false, false);
  assert.match(offline, /^Ovi cannot reach the server, so you are not signed in\. /);
  assert.match(expired, /^Your session has ended, so you are not signed in\. /);
  assert.match(unchecked, /^Your session could not be checked, so you are not signed in\. /);
  for (const notice of [offline, expired, unchecked])
    assert.match(notice, /The emergency details last saved here still open/);
  // Only an ended session is certain that signing in will work now.
  assert.match(expired, /Sign in to see current records\.$/);
  assert.doesNotMatch(offline, /Sign in to see/);
  // No connection is the more useful thing to say when both are true.
  assert.equal(signedOutNotice(true, true), offline);
});

test('the hospital’s place travels with the details; a pin from Google stays off the device', () => {
  const at = { latitude: 20.0122, longitude: 73.81604 };
  const withPlace = (place) => {
    const snap = snapshot();
    snap.group.preferredHospitalPlace = place;
    return snap;
  };
  // Live details carry the place as served, without the moment the server stamped on the pin.
  const served = {
    address: 'Nashik 422003',
    placeId: 'ChIJ_fictional-1',
    pin: { ...at, source: 'GOOGLE', setAt: '2027-01-01T00:00:00Z' },
  };
  assert.deepEqual(detailsFromSnapshot(withPlace(served)).group.preferredHospitalPlace, {
    address: 'Nashik 422003',
    placeId: 'ChIJ_fictional-1',
    pin: { ...at, source: 'GOOGLE' },
  });
  // The card keeps the address and the place id, which may be kept, and not Google's pin.
  const fromGoogle = cardFromSnapshot(userId, withPlace(served));
  assert.deepEqual(fromGoogle.group.preferredHospitalPlace, {
    address: 'Nashik 422003',
    placeId: 'ChIJ_fictional-1',
  });
  assert.deepEqual(parseCard(JSON.parse(JSON.stringify(fromGoogle))), fromGoogle);
  // A pin the person placed is theirs and is kept.
  const own = cardFromSnapshot(userId, withPlace({ pin: { ...at, source: 'PERSON' } }));
  assert.deepEqual(own.group.preferredHospitalPlace, { pin: { ...at, source: 'PERSON' } });
  assert.deepEqual(parseCard(JSON.parse(JSON.stringify(own))), own);
  // Google's pin alone leaves nothing to keep, and no place leaves the card as it always was.
  for (const place of [{ pin: { ...at, source: 'GOOGLE' } }, null, undefined, {}]) {
    const card = cardFromSnapshot(userId, withPlace(place));
    assert.equal('preferredHospitalPlace' in card.group, false);
    assert.equal('preferredHospitalPlace' in detailsFromSnapshot(withPlace(null)).group, false);
  }
  // A card whose place was changed by hand to another shape is refused whole.
  const good = () => JSON.parse(JSON.stringify(own));
  const place = (value) => ({
    ...good(),
    group: { ...good().group, preferredHospitalPlace: value },
  });
  for (const value of [
    'Nashik',
    { address: 9 },
    { address: 'a'.repeat(501) },
    { placeId: 'a/b' },
    { pin: { latitude: 91, longitude: 0, source: 'PERSON' } },
    { pin: { latitude: 20, longitude: 'x', source: 'PERSON' } },
    { pin: { ...at, source: 'GOOGLE' } },
    { pin: at },
  ])
    assert.equal(parseCard(place(value)), null, JSON.stringify(value));
  assert.ok(parseCard(place(null)));
  assert.ok(
    parseCard(place({ address: 'Nashik', placeId: 'ChIJ1', pin: { ...at, source: 'PERSON' } })),
  );
});
