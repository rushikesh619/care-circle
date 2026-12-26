import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DAILY_INVITE_ADDRESSES,
  MAX_INVITE_ADDRESSES,
  MAX_PENDING_INVITES,
  careReceiverTaken,
  distinctAddresses,
  ensureCareReceiverOpen,
  invitationLink,
  invitationPlan,
  invitedAs,
  joinsDirectly,
  mailName,
  pendingRoom,
} from '../server/invitation-rules.mts';

const refused = (fn, code = 'VALIDATION_FAILED', status = 422) =>
  assert.throws(fn, (error) => error.code === code && error.status === status);
const token = 'Qa0-_'.repeat(8) + 'xyz';
const admin = { userId: 'a', role: 'PRIMARY_ADMIN' },
  family = { userId: 'f', role: 'FAMILY_MEMBER' },
  caregiver = { userId: 'c', role: 'CAREGIVER' },
  receiver = { userId: 'r', role: 'CARE_RECIPIENT' };
const representative = { authorityType: 'AUTHORIZED_REPRESENTATIVE', recordedBy: 'a' },
  self = { authorityType: 'SELF', recordedBy: 'a' };
const facts = (over = {}) => ({
  members: [admin, family],
  pendingInvites: 0,
  consent: representative,
  ...over,
});

test('a code to share needs no email address, for one use or several', () => {
  // The owner's rule: an administrator can invite without knowing an address.
  assert.deepEqual(invitationPlan({ role: 'FAMILY_MEMBER', maxUses: 1 }), {
    role: 'FAMILY_MEMBER',
    maxUses: 1,
    addresses: [],
  });
  assert.deepEqual(invitationPlan({ role: 'CAREGIVER', maxUses: 5 }).addresses, []);
  assert.equal(invitationPlan({ role: 'CAREGIVER', maxUses: 10 }).maxUses, 10);
});

test('an invitation by email takes one address or several, each for one person', () => {
  assert.deepEqual(
    invitationPlan({ role: 'FAMILY_MEMBER', maxUses: 1, emails: ['a@example.test'] }).addresses,
    ['a@example.test'],
  );
  const many = Array.from({ length: MAX_INVITE_ADDRESSES }, (_, n) => 'p' + n + '@example.test');
  assert.deepEqual(invitationPlan({ role: 'CAREGIVER', maxUses: 1, emails: many }).addresses, many);
  // The single-address field of earlier contract versions still works.
  assert.deepEqual(
    invitationPlan({ role: 'CAREGIVER', maxUses: 1, intendedIdentifier: 'a@example.test' })
      .addresses,
    ['a@example.test'],
  );
});

test('requests whose parts disagree are refused', () => {
  const emails = ['a@example.test'];
  // An address makes the invitation personal: it cannot have several uses.
  refused(() => invitationPlan({ role: 'CAREGIVER', maxUses: 2, emails }));
  refused(() =>
    invitationPlan({ role: 'CAREGIVER', maxUses: 3, intendedIdentifier: 'a@example.test' }),
  );
  // One way of naming addresses at a time.
  refused(() =>
    invitationPlan({ role: 'CAREGIVER', maxUses: 1, emails, intendedIdentifier: 'b@example.test' }),
  );
  refused(() => invitationPlan({ role: 'CAREGIVER', maxUses: 1, emails: [] }));
  refused(() => invitationPlan({ role: 'CAREGIVER', maxUses: 1, emails: 'a@example.test' }));
  refused(() => invitationPlan({ role: 'CAREGIVER', maxUses: 1, emails: ['a@example.test', 7] }));
  refused(() => invitationPlan({ role: 'CAREGIVER', maxUses: 1, intendedIdentifier: null }));
  refused(() =>
    invitationPlan({
      role: 'CAREGIVER',
      maxUses: 1,
      emails: Array.from({ length: MAX_INVITE_ADDRESSES + 1 }, (_, n) => n + '@example.test'),
    }),
  );
  for (const maxUses of [0, 11, 1.5, Number.NaN])
    refused(() => invitationPlan({ role: 'CAREGIVER', maxUses }));
});

test('a care receiver invitation is for one person', () => {
  assert.equal(invitationPlan({ role: 'CARE_RECIPIENT', maxUses: 1 }).maxUses, 1);
  assert.deepEqual(
    invitationPlan({ role: 'CARE_RECIPIENT', maxUses: 1, emails: ['a@example.test'] }).addresses,
    ['a@example.test'],
  );
  refused(() => invitationPlan({ role: 'CARE_RECIPIENT', maxUses: 2 }));
  refused(() =>
    invitationPlan({
      role: 'CARE_RECIPIENT',
      maxUses: 1,
      emails: ['a@example.test', 'b@example.test'],
    }),
  );
});

test('the same address twice in one request is refused', () => {
  assert.deepEqual(distinctAddresses(['a@example.test', 'b@example.test']), [
    'a@example.test',
    'b@example.test',
  ]);
  assert.deepEqual(distinctAddresses([]), []);
  refused(() => distinctAddresses(['a@example.test', 'b@example.test', 'a@example.test']));
});

test('a circle holds twenty pending invitations, counting every address of a request', () => {
  assert.equal(MAX_PENDING_INVITES, 20);
  assert.equal(pendingRoom(0, 1), true);
  assert.equal(pendingRoom(19, 1), true);
  assert.equal(pendingRoom(20, 1), false);
  assert.equal(pendingRoom(11, 10), false);
  assert.equal(pendingRoom(10, 10), true);
  assert.equal(DAILY_INVITE_ADDRESSES, 40);
});

test('an invitation by email joins at once; a shared code always asks an administrator', () => {
  assert.equal(joinsDirectly({ intendedIdentifierHash: 'keyed-hash' }), true);
  // Whatever its number of uses: one use without an address still needs approval.
  assert.equal(joinsDirectly({}), false);
  assert.equal(joinsDirectly({ intendedIdentifierHash: null }), false);
  assert.equal(joinsDirectly({ intendedIdentifierHash: undefined }), false);
});

test('a circle with no care receiver can take one', () => {
  assert.equal(careReceiverTaken(facts()), null);
  assert.doesNotThrow(() => ensureCareReceiverOpen(facts()));
  // A removed care receiver has left the place open.
  assert.equal(
    careReceiverTaken(facts({ members: [admin, { ...receiver, removedAt: new Date() }] })),
    null,
  );
  // An unknown or missing consent record blocks nothing by itself.
  assert.equal(careReceiverTaken(facts({ consent: null })), null);
  assert.equal(careReceiverTaken(facts({ consent: { authorityType: 'SYNTHETIC_ONLY' } })), null);
});

test('a member who is the care receiver takes the place', () => {
  const taken = facts({ members: [admin, family, receiver] });
  assert.equal(careReceiverTaken(taken), 'MEMBER');
  refused(() => ensureCareReceiverOpen(taken), 'CARE_RECIPIENT_EXISTS', 409);
  // The care receiver does not stand in their own way when their role is set again.
  assert.equal(careReceiverTaken(taken, 'r'), null);
  assert.equal(careReceiverTaken(taken, { toHexString: () => 'r' }), null);
  // Anyone else's role cannot become care receiver.
  assert.equal(careReceiverTaken(taken, 'f'), 'MEMBER');
});

test('a pending care receiver invitation takes the place until it is used, revoked or expires', () => {
  assert.equal(careReceiverTaken(facts({ pendingInvites: 1 })), 'INVITED');
  refused(() => ensureCareReceiverOpen(facts({ pendingInvites: 1 })), 'CARE_RECIPIENT_EXISTS', 409);
  // The caller leaves out the invitation that is being used, so it can be accepted.
  assert.equal(careReceiverTaken(facts({ pendingInvites: 0 })), null);
});

test('a creator who is the person receiving care takes the place while they are a member', () => {
  // Recorded as the administrator with consent authority SELF: nobody else can be the receiver.
  assert.equal(careReceiverTaken(facts({ consent: self })), 'CREATOR');
  refused(() => ensureCareReceiverOpen(facts({ consent: self })), 'CARE_RECIPIENT_EXISTS', 409);
  assert.equal(careReceiverTaken(facts({ consent: self }), 'f'), 'CREATOR');
  // Ids are compared by value, whatever form the database gives them in.
  assert.equal(
    careReceiverTaken(
      facts({ consent: { authorityType: 'SELF', recordedBy: { toHexString: () => 'a' } } }),
    ),
    'CREATOR',
  );
  // Once that person has left the circle the place is open again.
  const left = facts({
    members: [
      { ...admin, removedAt: new Date() },
      { userId: 'f', role: 'PRIMARY_ADMIN' },
    ],
    consent: self,
  });
  assert.equal(careReceiverTaken(left), null);
  // A record that does not say who gave the consent blocks nothing.
  assert.equal(careReceiverTaken(facts({ consent: { authorityType: 'SELF' } })), null);
  assert.equal(
    careReceiverTaken(facts({ consent: { authorityType: 'SELF', recordedBy: null } })),
    null,
  );
  // Acting for someone else is not being the care receiver.
  assert.equal(
    careReceiverTaken(facts({ consent: representative, members: [admin, caregiver] })),
    null,
  );
});

test('the link carries the code in the fragment, which no server is sent', () => {
  const link = invitationLink('https://ovi.example', token);
  assert.equal(link, 'https://ovi.example/#invite=' + token);
  const url = new URL(link);
  assert.equal(url.search, '');
  assert.equal(url.pathname, '/');
  assert.equal(url.hash, '#invite=' + token);
  // A configured origin with a path or a trailing slash still gives the site's own address.
  assert.equal(invitationLink('https://ovi.example/app/', token), link);
  assert.equal(
    invitationLink('http://localhost:5173', token),
    'http://localhost:5173/#invite=' + token,
  );
});

test('no link is made without a usable origin or code', () => {
  assert.equal(invitationLink(null, token), null);
  assert.equal(invitationLink('', token), null);
  assert.equal(invitationLink('not an address', token), null);
  // A link in an email is never plain http to a real host.
  assert.equal(invitationLink('http://ovi.example', token), null);
  assert.equal(invitationLink('javascript:alert(1)', token), null);
  assert.equal(invitationLink('https://ovi.example', 'short'), null);
  assert.equal(invitationLink('https://ovi.example', token + '&x=1'), null);
});

test('roles are said in the words an invitation uses', () => {
  assert.equal(invitedAs('FAMILY_MEMBER'), 'a family member');
  assert.equal(invitedAs('CAREGIVER'), 'a caregiver');
  assert.equal(invitedAs('CARE_RECIPIENT'), 'the person receiving care');
  assert.equal(invitedAs('PRIMARY_ADMIN'), '');
  assert.equal(invitedAs(''), '');
});

test('a name in an email is one line with no control characters', () => {
  assert.equal(mailName('  Asha   Sharma '), 'Asha Sharma');
  assert.equal(mailName('Asha\r\nBcc: someone@example.test'), 'Asha Bcc: someone@example.test');
  assert.equal(mailName('A\u0000B\u2028C\u0085D'), 'A B C D');
  assert.equal(mailName('शिंदे परिवार'), 'शिंदे परिवार');
  assert.equal(mailName('x'.repeat(200)).length, 80);
  assert.match(mailName('x'.repeat(200)), /…$/);
  assert.equal(mailName('x'.repeat(200), 20).length, 20);
  for (const other of [null, undefined, 7, {}, ['Asha']]) assert.equal(mailName(other), '');
});
