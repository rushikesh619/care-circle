import assert from 'node:assert/strict';
import test from 'node:test';
import {
  byEmail,
  careReceiverNote,
  careReceiverPlace,
  deliveryPill,
  deliverySummary,
  inviteActionLabel,
  inviteActions,
  inviteExpiry,
  inviteHow,
  inviteLink,
  invitePill,
  inviteProblem,
  inviteRequest,
  inviteTitle,
  inviteUsage,
  MAX_INVITE_ADDRESSES,
  memberActions,
  offeredRoles,
  parseAddresses,
  requestName,
  requestPill,
  roleLabel,
  rolePill,
  searchMembers,
  shareText,
  sortMembers,
  teamProblem,
  waitingCount,
} from '../src/team-rules.mts';

const member = (userId, name, role, relationLabel) => ({ userId, name, role, relationLabel });
const admin = member('a', 'Rushikesh', 'PRIMARY_ADMIN', 'Son'),
  family = member('f', 'Asha', 'FAMILY_MEMBER', 'Daughter'),
  caregiver = member('c', 'Meera', 'CAREGIVER'),
  receiver = member('r', 'Aai', 'CARE_RECIPIENT', 'Self');
const invite = (over = {}) => ({
  role: 'FAMILY_MEMBER',
  status: 'PENDING',
  usedCount: 0,
  maxUses: 1,
  ...over,
});
const draft = (over = {}) => ({
  role: 'FAMILY_MEMBER',
  relation: 'Brother',
  how: 'code',
  people: 'one',
  uses: 5,
  addresses: '',
  ...over,
});

test('roles have a name and a colour of their own; an unknown one is still readable', () => {
  assert.equal(roleLabel('PRIMARY_ADMIN'), 'Primary admin');
  assert.equal(roleLabel('CARE_RECIPIENT'), 'Care recipient');
  assert.equal(roleLabel('SOMETHING_NEW'), 'Member');
  const tones = ['PRIMARY_ADMIN', 'FAMILY_MEMBER', 'CAREGIVER', 'CARE_RECIPIENT'].map(
    (role) => rolePill(role).tone,
  );
  assert.equal(new Set(tones).size, 4);
  assert.deepEqual(rolePill('SOMETHING_NEW'), { label: 'Member', tone: 'neutral' });
});

test('the roster is ordered by role, then name, and searched by name or relationship', () => {
  const zed = member('z', 'Zoya', 'FAMILY_MEMBER', 'Niece');
  const sorted = sortMembers([receiver, caregiver, zed, family, admin]);
  assert.deepEqual(
    sorted.map((m) => m.name),
    ['Rushikesh', 'Asha', 'Zoya', 'Meera', 'Aai'],
  );
  assert.deepEqual(
    searchMembers(sorted, ' ash ').map((m) => m.name),
    ['Asha'],
  );
  assert.deepEqual(
    searchMembers(sorted, 'niece').map((m) => m.name),
    ['Zoya'],
  );
  assert.equal(searchMembers(sorted, '').length, 5);
  assert.equal(searchMembers(sorted, 'nobody').length, 0);
});

test('only an administrator gets actions, never on themselves; only family can be made admin', () => {
  const me = { userId: 'a', admin: true };
  assert.deepEqual(memberActions(admin, me), []);
  assert.deepEqual(memberActions(family, me), ['role', 'promote', 'remove']);
  assert.deepEqual(memberActions(caregiver, me), ['role', 'remove']);
  assert.deepEqual(memberActions(receiver, me), ['role', 'remove']);
  assert.deepEqual(memberActions(family, { userId: 'c', admin: false }), []);
});

test('the care recipient’s place: a member, the creator for themselves, or an open invitation', () => {
  const open = { members: [admin, family], invites: [] };
  assert.equal(careReceiverPlace(open), null);
  assert.equal(careReceiverPlace({ ...open, members: [admin, receiver] }), 'MEMBER');
  // Changing the recipient's own role does not count them against themselves.
  assert.equal(careReceiverPlace({ ...open, members: [admin, receiver] }, 'r'), null);
  assert.equal(
    careReceiverPlace({ ...open, consent: { authorityType: 'SELF', recordedBy: 'a' } }),
    'CREATOR',
  );
  // That creator has left: the place is open again (owner decision, 27 Dec 2026).
  assert.equal(
    careReceiverPlace({ ...open, consent: { authorityType: 'SELF', recordedBy: 'gone' } }),
    null,
  );
  assert.equal(
    careReceiverPlace({
      ...open,
      consent: { authorityType: 'AUTHORIZED_REPRESENTATIVE', recordedBy: 'a' },
    }),
    null,
  );
  const waiting = invite({ role: 'CARE_RECIPIENT' });
  assert.equal(careReceiverPlace({ ...open, invites: [waiting] }), 'INVITED');
  for (const closed of [
    { status: 'REVOKED' },
    { status: 'EXPIRED' },
    { status: 'ACCEPTED', usedCount: 1 },
    { role: 'CAREGIVER' },
  ])
    assert.equal(careReceiverPlace({ ...open, invites: [{ ...waiting, ...closed }] }), null);
  for (const place of ['MEMBER', 'CREATOR', 'INVITED'])
    assert.match(careReceiverNote(place), /^A circle has one care recipient/);
  assert.equal(careReceiverNote(null), '');
});

test('the care recipient role is offered only while the place is open, or to its holder', () => {
  assert.deepEqual(offeredRoles(null), ['FAMILY_MEMBER', 'CAREGIVER', 'CARE_RECIPIENT']);
  assert.deepEqual(offeredRoles('MEMBER'), ['FAMILY_MEMBER', 'CAREGIVER']);
  assert.deepEqual(offeredRoles('INVITED'), ['FAMILY_MEMBER', 'CAREGIVER']);
  assert.deepEqual(offeredRoles('CREATOR', 'CARE_RECIPIENT'), [
    'FAMILY_MEMBER',
    'CAREGIVER',
    'CARE_RECIPIENT',
  ]);
  // An administrator's row keeps its own role as a choice; nobody else is offered it here.
  assert.deepEqual(offeredRoles('MEMBER', 'PRIMARY_ADMIN'), [
    'PRIMARY_ADMIN',
    'FAMILY_MEMBER',
    'CAREGIVER',
  ]);
});

test('an invitation by email shows its address; a code to share says who approves', () => {
  const emailed = { email: 'asha@example.com', needsApproval: false },
    shared = { needsApproval: true },
    older = {};
  assert.equal(byEmail(emailed), true);
  assert.equal(byEmail(shared), false);
  // A server from before 2.23.0 sends neither field: treated as a code to share.
  assert.equal(byEmail(older), false);
  assert.equal(inviteTitle(emailed), 'asha@example.com');
  assert.equal(inviteTitle(shared), 'Code to share');
  assert.equal(inviteTitle({ needsApproval: false }), 'Invitation for one email address');
  assert.equal(inviteHow(emailed), 'Joins without approval');
  assert.equal(inviteHow(shared), 'You approve each request');
  assert.deepEqual(invitePill({ status: 'PENDING', ...emailed }), {
    label: 'Waiting to join',
    tone: 'warning',
  });
  assert.deepEqual(invitePill({ status: 'PENDING', ...shared }), {
    label: 'Open',
    tone: 'warning',
  });
  assert.equal(invitePill({ status: 'ACCEPTED', ...emailed }).label, 'Joined');
  assert.equal(invitePill({ status: 'ACCEPTED', ...shared }).label, 'Used up');
  assert.deepEqual(invitePill({ status: 'REVOKED' }), { label: 'Revoked', tone: 'danger' });
  assert.deepEqual(invitePill({ status: 'EXPIRED' }), { label: 'Expired', tone: 'neutral' });
});

test('usage is shown for a code several people can use, never above its limit', () => {
  assert.equal(inviteUsage({ usedCount: 0, maxUses: 1 }), null);
  assert.deepEqual(inviteUsage({ usedCount: 2, maxUses: 5 }), {
    text: '2 of 5 used',
    used: 2,
    of: 5,
  });
  assert.equal(inviteUsage({ usedCount: 9, maxUses: 5 }).used, 5);
});

test('expiry is said in days, then hours, then minutes, and flagged in the last day', () => {
  const now = Date.parse('2026-12-27T06:00:00Z'),
    at = (ms) => new Date(now + ms).toISOString(),
    h = 3600_000;
  assert.deepEqual(inviteExpiry(at(72 * h), now), { text: 'Expires in 3 days', soon: false });
  assert.deepEqual(inviteExpiry(at(50 * h), now), { text: 'Expires in 2 days', soon: false });
  assert.deepEqual(inviteExpiry(at(30 * h), now), { text: 'Expires tomorrow', soon: false });
  assert.deepEqual(inviteExpiry(at(23.5 * h), now), { text: 'Expires in 23 hours', soon: true });
  assert.deepEqual(inviteExpiry(at(1 * h), now), { text: 'Expires in 1 hour', soon: true });
  assert.deepEqual(inviteExpiry(at(0.5 * h), now), { text: 'Expires in 30 minutes', soon: true });
  assert.deepEqual(inviteExpiry(at(20_000), now), { text: 'Expires in 1 minute', soon: true });
  assert.deepEqual(inviteExpiry(at(-1), now), { text: '', soon: false });
  assert.deepEqual(inviteExpiry('not a date', now), { text: '', soon: false });
});

test('an open invitation offers sharing, replacing and revoking; a closed one nothing', () => {
  const full = { status: 'PENDING', canRevealCode: true, canRotateCode: true };
  assert.deepEqual(inviteActions(full), ['share', 'rotate', 'revoke']);
  // Created by another administrator: its code is theirs to show.
  assert.deepEqual(inviteActions({ status: 'PENDING' }), ['revoke']);
  // From before codes were kept: a new code, or the original handed back.
  const legacy = { status: 'PENDING', canRevealCode: false, canRotateCode: true };
  assert.deepEqual(inviteActions(legacy), ['rotate', 'remember', 'revoke']);
  for (const status of ['ACCEPTED', 'EXPIRED', 'REVOKED'])
    assert.deepEqual(inviteActions({ ...full, status }), []);
  assert.equal(inviteActionLabel('share', full), 'Share code');
  assert.equal(inviteActionLabel('rotate', full), 'Replace code');
  assert.equal(inviteActionLabel('rotate', legacy), 'Generate new code');
  assert.equal(inviteActionLabel('remember', legacy), 'Save the original code');
  assert.equal(inviteActionLabel('revoke', full), 'Revoke');
});

test('join requests: a label per status, a name even when none came, and the waiting count', () => {
  assert.deepEqual(requestPill({ status: 'PENDING_APPROVAL' }), {
    label: 'Waiting for you',
    tone: 'warning',
  });
  assert.deepEqual(requestPill({ status: 'APPROVED' }), { label: 'Approved', tone: 'success' });
  assert.deepEqual(requestPill({ status: 'REJECTED' }), { label: 'Rejected', tone: 'danger' });
  assert.equal(requestName({ name: 'Nikhil' }), 'Nikhil');
  assert.equal(requestName({ name: null }), 'Someone');
  assert.equal(
    waitingCount([
      { status: 'PENDING_APPROVAL' },
      { status: 'APPROVED' },
      { status: 'PENDING_APPROVAL' },
    ]),
    2,
  );
});

test('typed addresses are split, lower-cased and listed once; what is not an address is named', () => {
  assert.deepEqual(parseAddresses('Asha@Example.com, ravi@example.com;\n  asha@example.com '), {
    addresses: ['asha@example.com', 'ravi@example.com'],
    invalid: [],
  });
  assert.deepEqual(parseAddresses('asha@example.com not-an-address @x.y a@b not-an-address'), {
    addresses: ['asha@example.com'],
    invalid: ['not-an-address', '@x.y', 'a@b'],
  });
  assert.deepEqual(parseAddresses('  \n '), { addresses: [], invalid: [] });
  assert.equal(parseAddresses('a'.repeat(250) + '@example.com').invalid.length, 1);
});

test('an invitation is checked before it is sent, and the problem belongs to a field', () => {
  assert.equal(inviteProblem(draft()), null);
  assert.equal(inviteProblem(draft({ people: 'several', uses: 2 })), null);
  assert.equal(inviteProblem(draft({ people: 'several', uses: 10 })), null);
  for (const uses of [1, 11, 2.5, Number.NaN])
    assert.deepEqual(inviteProblem(draft({ people: 'several', uses })), {
      field: 'uses',
      text: 'Choose a number from 2 to 10.',
    });
  // A care recipient invitation is for one person whatever was left chosen.
  assert.equal(inviteProblem(draft({ role: 'CARE_RECIPIENT', people: 'several', uses: 99 })), null);
  const email = (addresses, over = {}) =>
    inviteProblem(draft({ how: 'email', addresses, ...over }));
  assert.equal(email('asha@example.com'), null);
  assert.equal(email('')?.text, 'Enter at least one email address.');
  assert.equal(email('asha@example.com, nope')?.text, '“nope” is not an email address.');
  assert.equal(
    email('nope, also-not, third')?.text,
    '“nope” is not an email address. 2 more need checking.',
  );
  assert.match(
    email('a@example.com b@example.com', { role: 'CARE_RECIPIENT' })?.text ?? '',
    /takes one email address/,
  );
  const many = (n) => Array.from({ length: n }, (_, i) => 'p' + i + '@example.com').join(', ');
  assert.equal(email(many(MAX_INVITE_ADDRESSES)), null);
  assert.match(
    email(many(MAX_INVITE_ADDRESSES + 1))?.text ?? '',
    /up to 50 addresses; this has 51/,
  );
  assert.equal(email('nope')?.field, 'addresses');
});

test('the request carries what the server expects for each way of inviting', () => {
  assert.deepEqual(inviteRequest(draft()), {
    role: 'FAMILY_MEMBER',
    relationLabel: 'Brother',
    maxUses: 1,
  });
  assert.deepEqual(inviteRequest(draft({ people: 'several', uses: 4, relation: '  Cousin ' })), {
    role: 'FAMILY_MEMBER',
    relationLabel: 'Cousin',
    maxUses: 4,
  });
  // Caregivers have no family relationship: the field is never sent for them.
  assert.deepEqual(inviteRequest(draft({ role: 'CAREGIVER', relation: 'ignored' })), {
    role: 'CAREGIVER',
    maxUses: 1,
  });
  assert.deepEqual(
    inviteRequest(
      draft({ how: 'email', people: 'several', addresses: 'A@example.com\nb@example.com' }),
    ),
    {
      role: 'FAMILY_MEMBER',
      relationLabel: 'Brother',
      maxUses: 1,
      emails: ['a@example.com', 'b@example.com'],
    },
  );
  assert.equal(
    inviteRequest(draft({ role: 'CARE_RECIPIENT', relation: 'Self', people: 'several' })).maxUses,
    1,
  );
});

test('a link keeps the code in the fragment, and the shared text carries link and code', () => {
  const code = 'c'.repeat(43);
  assert.equal(inviteLink('https://ovi.example', code), 'https://ovi.example/#invite=' + code);
  assert.equal(inviteLink('https://ovi.example/', code), 'https://ovi.example/#invite=' + code);
  const text = shareText('Aai', 'https://ovi.example/#invite=' + code, code, 'Ovi');
  assert.match(text, /^You are invited to join the care circle for Aai on Ovi\./);
  assert.ok(text.includes('Open this link to join: https://ovi.example/#invite=' + code));
  assert.ok(text.endsWith('use this code: ' + code));
  assert.match(shareText('', 'l', code, 'Ovi'), /^You are invited to join a care circle on Ovi\./);
});

test('each invitation email has its outcome in words, and a batch its summary', () => {
  assert.deepEqual(deliveryPill('SENT'), { label: 'Email sent', tone: 'success', sent: true });
  for (const outcome of [
    'EMAIL_UNAVAILABLE',
    'ADDRESS_NOT_EMAILED',
    'DAILY_LIMIT',
    'SEND_FAILED',
  ]) {
    const pill = deliveryPill(outcome);
    assert.equal(pill.sent, false);
    assert.match(pill.label, /^Not sent: /);
  }
  // No outcome reported (an older server): not claimed as sent.
  assert.equal(deliveryPill(undefined).sent, false);
  const sent = { delivery: 'SENT' },
    failed = { delivery: 'DAILY_LIMIT' };
  assert.equal(deliverySummary([sent]), '1 invitation created. The email was sent.');
  assert.equal(deliverySummary([sent, sent]), '2 invitations created. All emails were sent.');
  assert.equal(
    deliverySummary([failed]),
    '1 invitation created. No email was sent: send the link yourself.',
  );
  assert.equal(
    deliverySummary([failed, failed]),
    '2 invitations created. No emails were sent: send each person their link yourself.',
  );
  assert.equal(
    deliverySummary([sent, failed]),
    '2 invitations created. 1 email sent; send the other person their link yourself.',
  );
  assert.equal(
    deliverySummary([sent, sent, failed, failed]),
    '4 invitations created. 2 emails sent; send the others their link yourself.',
  );
});

test('a refusal is said in words; an unknown code is at least readable', () => {
  assert.match(teamProblem('CARE_RECIPIENT_EXISTS'), /one care recipient/);
  assert.match(teamProblem('INVITE_NOT_FOUND'), /only for the account with that email address/);
  assert.match(teamProblem('LAST_ADMIN_REQUIRED'), /needs an administrator/);
  assert.equal(teamProblem('SOME_NEW_CODE'), 'some new code');
  assert.equal(teamProblem(''), 'The request failed.');
  for (const code of ['VERSION_CONFLICT', 'INVITE_USED', 'INVITE_EXPIRED', 'DUPLICATE_MEMBER'])
    assert.doesNotMatch(teamProblem(code), /_/);
});
