import { expect, test } from '@playwright/test';
import { goTo } from './shell-actions.mjs';

// The Team page (UI/UX step 16): people, join requests and invitations on one page, with every
// form in a dialog; inviting with a code to share or by email; one care recipient per circle;
// and opening an invitation link. Every API call is mocked; the mock keeps the circle's state,
// so the page shows what its own requests changed.
function error(route, status, code) {
  return route.fulfill({
    status,
    json: { error: { code, message: code, details: {}, requestId: 'synthetic-qa' } },
  });
}
const id = (n) => String(n).padStart(24, '0');
const userId = id(1),
  groupId = id(2),
  timestamp = '2026-12-09T12:00:00Z',
  base = '/groups/' + groupId;
const token =
  'test.' +
  Buffer.from(
    JSON.stringify({ sub: userId, sid: userId, exp: Math.floor(Date.now() / 1000) + 900 }),
  ).toString('base64url') +
  '.test';
const codeOf = (letter) => letter.repeat(43);
const inHours = (hours) => new Date(Date.now() + hours * 3600_000).toISOString();
const member = (n, name, role, relationLabel) => ({
  userId: id(n),
  name,
  role,
  ...(relationLabel ? { relationLabel } : {}),
  version: 1,
});
const me = member(1, 'QA admin', 'PRIMARY_ADMIN', 'Son'),
  asha = member(11, 'Asha', 'FAMILY_MEMBER', 'Daughter'),
  ravi = member(12, 'Ravi', 'CAREGIVER'),
  aai = member(13, 'Aai', 'CARE_RECIPIENT', 'Self');
const invitation = (n, over = {}) => ({
  id: id(n),
  groupId,
  version: 1,
  role: 'FAMILY_MEMBER',
  relationLabel: 'Brother',
  maxUses: 1,
  usedCount: 0,
  status: 'PENDING',
  expiresAt: inHours(60),
  canRevealCode: true,
  canRotateCode: true,
  needsApproval: true,
  ...over,
});
const joinRequest = (n, name, over = {}) => ({
  id: id(n),
  groupId,
  version: 1,
  userId: id(n + 100),
  status: 'PENDING_APPROVAL',
  name,
  email: name.toLowerCase() + '@example.test',
  ...over,
});

/** The circle a test starts from; `over` replaces parts of it. */
const circle = (over = {}) => ({
  role: 'PRIMARY_ADMIN',
  members: [me, asha, ravi],
  invites: [],
  requests: [],
  consent: null,
  // Circles the account belongs to; emptied when it leaves.
  joined: true,
  // What the next invitation email reports, by address; anything else is 'SENT'.
  delivery: {},
  // What the server says to the next change instead of doing it: an error code, or 'LOST'
  // for a request whose answer never arrives.
  refuse: '',
  // What `POST /invites/accept` answers.
  accept: 'APPROVED',
  calls: [],
  nextId: 60,
  ...over,
});

async function mock(page, state) {
  const group = () => ({
    id: groupId,
    version: 1,
    membershipVersion: 1,
    name: 'Synthetic QA circle',
    timezone: 'Asia/Kolkata',
    recipient: { name: 'Fictional recipient' },
    emergencyContacts: [],
    role: state.role,
    updatedAt: timestamp,
  });
  const filtered = (rows, url) => {
    const status = url.searchParams.get('status');
    return { items: status ? rows.filter((r) => r.status === status) : rows, nextCursor: null };
  };
  await page.route('**/api/v2/**', async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname.replace('/api/v2', ''),
      method = request.method();
    if (path === '/auth/refresh') return error(route, 401, 'SESSION_REVOKED');
    if (path === '/auth/login')
      return route.fulfill({
        json: {
          accessToken: token,
          expiresIn: 900,
          user: { id: userId, name: 'QA admin', timezone: 'Asia/Kolkata', mfaEnabled: true },
        },
      });
    if (path === '/groups' && method === 'GET')
      return route.fulfill({ json: { items: state.joined ? [group()] : [], nextCursor: null } });
    if (path === base + '/snapshot')
      return route.fulfill({
        json: {
          snapshotId: '11111111-1111-4111-8111-111111111111',
          serverTime: timestamp,
          group: group(),
          tasks: [],
          medications: [],
          doseLogs: [],
          truncated: false,
          members: state.members,
          ...(state.consent ? { consent: state.consent } : {}),
        },
      });
    if (path === '/notifications/unread-count') return route.fulfill({ json: { count: 0 } });
    if (path === '/auth/mfa/recovery-codes' && method === 'GET')
      return route.fulfill({ json: { remaining: 10, createdAt: timestamp } });
    if (method === 'GET') {
      if (path === base + '/invites') return route.fulfill({ json: filtered(state.invites, url) });
      if (path === base + '/redemptions')
        return route.fulfill({ json: filtered(state.requests, url) });
      if (path.startsWith(base + '/'))
        return route.fulfill({ json: { items: [], nextCursor: null } });
      return error(route, 404, 'RESOURCE_NOT_FOUND');
    }

    // Every change is recorded with what it carried.
    const body = request.postData() ? request.postDataJSON() : undefined,
      headers = request.headers();
    state.calls.push({
      method,
      path,
      body,
      version: headers['if-match'],
      key: headers['idempotency-key'],
    });
    if (state.refuse === 'LOST') {
      state.refuse = '';
      return route.abort('connectionreset');
    }
    if (state.refuse) {
      const code = state.refuse;
      state.refuse = '';
      return error(route, code === 'VALIDATION_FAILED' ? 422 : 409, code);
    }
    if (path === '/invites/accept') {
      if (state.accept === 'INVITE_NOT_FOUND') return error(route, 404, 'INVITE_NOT_FOUND');
      if (state.accept === 'APPROVED') state.joined = true;
      return route.fulfill({
        status: 202,
        json: { id: id(90), groupId, version: 1, userId, status: state.accept },
      });
    }
    if (path === base + '/invites') {
      const letters = 'abcdefghijklmnopqrstuvwxyz';
      const issued = (body.emails ?? [null]).map((email, n) => {
        const invite = invitation(state.nextId++, {
          role: body.role,
          relationLabel: body.relationLabel,
          maxUses: body.maxUses,
          ...(email ? { email, needsApproval: false } : {}),
        });
        if (!invite.relationLabel) delete invite.relationLabel;
        state.invites.unshift(invite);
        return {
          invite,
          token: codeOf(letters[n]),
          ...(email ? { delivery: state.delivery[email] ?? 'SENT' } : {}),
        };
      });
      return route.fulfill({
        status: 201,
        json: { invite: issued[0].invite, token: issued[0].token, invites: issued },
      });
    }
    const inviteMatch = /\/invites\/([0-9]+)(?:\/(reveal|rotate|remember))?$/.exec(path),
      invite = inviteMatch && state.invites.find((i) => i.id === inviteMatch[1]);
    if (invite && inviteMatch[2] === 'reveal')
      return route.fulfill({ json: { invite, token: codeOf('r') } });
    if (invite && inviteMatch[2] === 'rotate') {
      invite.version++;
      return route.fulfill({ json: { invite, token: codeOf('n') } });
    }
    if (invite && inviteMatch[2] === 'remember') {
      invite.version++;
      invite.canRevealCode = true;
      return route.fulfill({ json: { invite, token: body.token } });
    }
    if (invite && method === 'DELETE') {
      invite.status = 'REVOKED';
      return route.fulfill({ status: 204 });
    }
    const decision = /\/redemptions\/([0-9]+)\/decision$/.exec(path),
      asked = decision && state.requests.find((r) => r.id === decision[1]);
    if (asked) {
      asked.status = body.approve ? 'APPROVED' : 'REJECTED';
      asked.version++;
      if (body.approve)
        state.members = [
          ...state.members,
          { userId: asked.userId, name: asked.name, role: 'CAREGIVER', version: 1 },
        ];
      const { name: _name, email: _email, ...answer } = asked;
      return route.fulfill({ json: answer });
    }
    const memberMatch = /\/members\/([0-9]+)$/.exec(path),
      person = memberMatch && state.members.find((m) => m.userId === memberMatch[1]);
    if (person && method === 'PATCH') {
      const changed = { ...person, role: body.role, version: person.version + 1 };
      if (body.relationLabel) changed.relationLabel = body.relationLabel;
      else delete changed.relationLabel;
      state.members = state.members.map((m) => (m === person ? changed : m));
      return route.fulfill({ json: changed });
    }
    if (person && method === 'DELETE') {
      state.members = state.members.filter((m) => m !== person);
      return route.fulfill({ status: 204 });
    }
    if (path === base + '/transfer-admin') {
      state.members = state.members.map((m) =>
        m.userId === body.userId ? { ...m, role: 'PRIMARY_ADMIN', version: m.version + 1 } : m,
      );
      return route.fulfill({ json: group() });
    }
    if (path === base + '/leave') {
      state.joined = false;
      return route.fulfill({ status: 204 });
    }
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
}

async function signIn(page) {
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
}
async function openTeam(page, state) {
  await mock(page, state);
  await page.goto('/');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await goTo(page, 'Team');
  await expect(page.getByRole('heading', { name: 'Care team' })).toBeVisible();
}
const section = (page, name) => page.getByRole('region', { name });
const row = (page, text) => page.locator('.team-row', { hasText: text });
const changes = (state) => state.calls.map((c) => c.method + ' ' + c.path.replace(base, ''));
/** Replaces the clipboard with one the test can read. */
async function fakeClipboard(page) {
  await page.addInitScript(() => {
    globalThis.copied = [];
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text) => void globalThis.copied.push(text) },
    });
  });
}
const copied = (page) => page.evaluate(() => globalThis.copied);
const noOverflow = (page) =>
  expect
    .poll(() =>
      page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1,
      ),
    )
    .toBe(true);

test('people are listed by role with what an administrator may do in a menu; nothing is edited in the list', async ({
  page,
}) => {
  const state = circle({ members: [ravi, aai, asha, me] });
  await openTeam(page, state);
  const team = section(page, 'Care team');
  await expect(team.getByText('4 people in this circle')).toBeVisible();
  // Administrators, family, caregivers, then the care recipient.
  await expect(team.locator('.team-row-name strong')).toHaveText([
    'QA admin',
    'Asha',
    'Ravi',
    'Aai',
  ]);
  await expect(row(team, 'QA admin').getByText('You', { exact: true })).toBeVisible();
  await expect(row(team, 'QA admin').locator('.team-row-meta')).toContainText('Primary admin');
  await expect(row(team, 'Asha').locator('.team-row-meta')).toContainText('Daughter');
  await expect(row(team, 'Ravi').locator('.team-row-meta')).toHaveText('Caregiver');
  // No form is open in any row, and there is no browser pop-up to answer.
  await expect(team.getByRole('combobox')).toHaveCount(0);
  await expect(team.getByRole('textbox')).toHaveCount(0);
  // The administrator has no menu on their own row.
  await expect(page.getByRole('button', { name: 'Actions for QA admin' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Actions for Asha' }).click();
  await expect(page.getByRole('menuitem')).toHaveText([
    'Change role',
    'Make administrator',
    'Remove from circle',
  ]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Actions for Asha' })).toBeFocused();
  // Only a family member can be made an administrator.
  await page.getByRole('button', { name: 'Actions for Ravi' }).click();
  await expect(page.getByRole('menuitem')).toHaveText(['Change role', 'Remove from circle']);
  await page.keyboard.press('Escape');
  await noOverflow(page);
  expect(state.calls).toEqual([]);
});

test('someone who is not an administrator sees the team and can leave, and nothing else', async ({
  page,
}) => {
  const state = circle({
    role: 'CAREGIVER',
    members: [member(9, 'Other admin', 'PRIMARY_ADMIN'), asha, member(1, 'QA admin', 'CAREGIVER')],
  });
  await openTeam(page, state);
  await expect(page.locator('.team-row')).toHaveCount(3);
  await expect(page.getByRole('heading', { name: 'Invitations' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Join requests' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Invite/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Actions for/ })).toHaveCount(0);

  // Leaving asks first, and says what it means.
  await page.getByRole('button', { name: 'More team actions' }).click();
  await page.getByRole('menuitem', { name: 'Leave care circle' }).click();
  const question = page.getByRole('dialog', { name: 'Leave this care circle?' });
  await expect(question).toContainText('your open handovers become unassigned');
  await question.getByRole('button', { name: 'Cancel' }).click();
  expect(state.calls).toEqual([]);
  await page.getByRole('button', { name: 'More team actions' }).click();
  await page.getByRole('menuitem', { name: 'Leave care circle' }).click();
  await question.getByRole('button', { name: 'Leave care circle' }).click();
  await expect.poll(() => changes(state)).toEqual(['POST /leave']);
  expect(state.calls[0].version).toBe('"1"');
  await expect(page.getByText('You left the care circle.')).toBeVisible();
  // With no circle left, the account is back at the first choice.
  await expect(
    page.getByRole('heading', { name: 'How would you like to get started?' }),
  ).toBeVisible();
});

test('a code to share: for one person by default, for several on request; the result shows link and code', async ({
  page,
}) => {
  await fakeClipboard(page);
  const state = circle();
  await openTeam(page, state);
  const origin = new URL(page.url()).origin;
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite a member' });
  // Family member, a code to share, one person: the defaults.
  await expect(dialog.getByRole('radio', { name: /^Family member/ })).toBeChecked();
  await expect(dialog.getByRole('radio', { name: /^Share a code or link/ })).toBeChecked();
  await expect(dialog.getByRole('radio', { name: 'One person' })).toBeChecked();
  await expect(dialog.getByLabel('Number of people')).toHaveCount(0);
  // No email address is asked for.
  await expect(dialog.getByLabel(/email address/i)).toHaveCount(0);
  await dialog.getByLabel('Relationship to recipient').fill('Brother');
  await dialog.getByRole('button', { name: 'Create invitation' }).click();

  const result = page.getByRole('dialog', { name: 'Share this invitation' });
  await expect(result).toContainText('Each request appears under Join requests for you to approve');
  await expect(result.getByLabel('Invitation link')).toHaveValue(
    origin + '/#invite=' + codeOf('a'),
  );
  await expect(result.locator('code')).toHaveText(codeOf('a'));
  // The link as a QR code, to scan in person, and as a picture to print or send.
  const qr = result.getByRole('img', { name: 'Invitation QR code' });
  await expect(qr).toBeVisible();
  await expect(qr.locator('path')).toHaveAttribute('d', /^M\d+ \d+h1v1h-1z/);
  expect(state.calls[0]).toMatchObject({
    method: 'POST',
    path: base + '/invites',
    body: { role: 'FAMILY_MEMBER', relationLabel: 'Brother', maxUses: 1 },
  });
  await result.getByRole('button', { name: 'Copy link' }).click();
  await expect(result.getByRole('status')).toHaveText('Link copied. Send it privately.');
  await result.getByRole('button', { name: 'Copy code' }).click();
  await expect(result.getByRole('status')).toHaveText('Code copied. Send it privately.');
  expect(await copied(page)).toEqual([origin + '/#invite=' + codeOf('a'), codeOf('a')]);
  const [picture] = await Promise.all([
    page.waitForEvent('download'),
    result.getByRole('button', { name: 'Save as image' }).click(),
  ]);
  expect(picture.suggestedFilename()).toBe('care-circle-invitation.png');
  await expect(result.locator('.invite-qr').getByRole('status')).toHaveText(
    'Picture saved. Anyone who scans it can ask to join, so send it privately.',
  );
  await noOverflow(page);
  await result.getByRole('button', { name: 'Done' }).click();
  await expect(result).toHaveCount(0);

  // The new invitation is in the list, as a code to share that needs approval.
  const invitations = section(page, 'Invitations');
  await expect(row(invitations, 'Code to share')).toContainText('Family member · Brother');
  await expect(row(invitations, 'Code to share')).toContainText('You approve each request');

  // Several people: the number is asked for and checked; a caregiver has no relationship.
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  await dialog.getByRole('radio', { name: /^Caregiver/ }).check();
  await dialog.getByRole('radio', { name: 'Several people' }).check();
  const number = dialog.getByLabel('Number of people');
  await expect(number).toHaveValue('5');
  await number.fill('4');
  await dialog.getByRole('button', { name: 'Create invitation' }).click();
  await expect(result).toContainText('Up to 4 people can use it.');
  expect(state.calls[1].body).toEqual({ role: 'CAREGIVER', maxUses: 4 });
  await result.getByRole('button', { name: 'Done' }).click();
  await expect(row(invitations, 'Caregiver')).toContainText('0 of 4 used');
});

test('invite by email: several addresses at once, each with what became of its email', async ({
  page,
}) => {
  await fakeClipboard(page);
  const state = circle({ delivery: { 'b@example.test': 'DAILY_LIMIT' } });
  await openTeam(page, state);
  const origin = new URL(page.url()).origin;
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite a member' });
  await dialog.getByLabel('Relationship to recipient').fill('Cousin');
  await dialog.getByRole('radio', { name: /^Invite by email/ }).check();
  // The choice between one person and several belongs to a shared code only.
  await expect(dialog.getByRole('radio', { name: 'One person' })).toHaveCount(0);
  const addresses = dialog.getByLabel('Test email addresses');
  await expect(dialog).toContainText('nobody sees who else was invited');

  // Nothing typed, then something that is not an address: named at the field, nothing sent.
  await dialog.getByRole('button', { name: 'Send invitation' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Enter at least one email address.');
  await addresses.fill('A@Example.test, b@example.test\nnot-an-address');
  await expect(dialog.getByRole('alert')).toHaveText('“not-an-address” is not an email address.');
  await expect(addresses).toHaveAttribute('aria-invalid', 'true');
  expect(state.calls).toEqual([]);

  // Corrected: one request with every address, lower-cased and listed once.
  await addresses.fill('A@Example.test, b@example.test\na@example.test');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Send invitation' }).click();
  const result = page.getByRole('dialog', { name: 'Invitations created' });
  await expect(result).toBeVisible();
  expect(state.calls).toHaveLength(1);
  expect(state.calls[0].body).toEqual({
    role: 'FAMILY_MEMBER',
    relationLabel: 'Cousin',
    maxUses: 1,
    emails: ['a@example.test', 'b@example.test'],
  });
  await expect(result.getByRole('status').first()).toHaveText(
    '2 invitations created. 1 email sent; send the other person their link yourself.',
  );
  const sent = result.getByRole('listitem');
  await expect(sent).toHaveCount(2);
  await expect(sent.nth(0)).toContainText('a@example.test');
  await expect(sent.nth(0)).toContainText('Email sent');
  await expect(sent.nth(0).getByRole('button')).toHaveCount(0);
  await expect(sent.nth(1)).toContainText('Not sent: today’s email allowance is used up');
  // The invitation exists even though its email did not go: its own link can be passed on.
  await result.getByRole('button', { name: 'Copy link for b@example.test' }).click();
  expect(await copied(page)).toEqual([origin + '/#invite=' + codeOf('b')]);
  await expect(result).toContainText('shows nobody else');
  await noOverflow(page);
  await result.getByRole('button', { name: 'Done' }).click();

  // The list shows each address in full, and that these people join without approval.
  const invitations = section(page, 'Invitations');
  for (const address of ['a@example.test', 'b@example.test']) {
    await expect(row(invitations, address)).toContainText('Waiting to join');
    await expect(row(invitations, address)).toContainText('Joins without approval');
  }
});

test('one care recipient: the role is offered only while the place is open', async ({ page }) => {
  // Open: the role can be invited, for one person only.
  const state = circle();
  await openTeam(page, state);
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite a member' });
  await dialog.getByRole('radio', { name: /^Care recipient/ }).check();
  await expect(dialog.getByRole('radio', { name: 'Several people' })).toHaveCount(0);
  await dialog.getByRole('radio', { name: /^Invite by email/ }).check();
  await expect(dialog.getByLabel('Their test email address')).toBeVisible();
  await dialog.getByRole('radio', { name: /^Share a code or link/ }).check();
  await dialog.getByLabel('Relationship to recipient').fill('Self');
  await dialog.getByRole('button', { name: 'Create invitation' }).click();
  expect(state.calls[0].body).toEqual({
    role: 'CARE_RECIPIENT',
    relationLabel: 'Self',
    maxUses: 1,
  });
  await page
    .getByRole('dialog', { name: 'Share this invitation' })
    .getByRole('button', { name: 'Done' })
    .click();

  // That open invitation now holds the place: for a new invitation and for a role change.
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(dialog.getByRole('radio', { name: /^Care recipient/ })).toHaveCount(0);
  await expect(dialog).toContainText('an invitation for that place is still open');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Actions for Asha' }).click();
  await page.getByRole('menuitem', { name: 'Change role' }).click();
  const roleDialog = page.getByRole('dialog', { name: 'Change role: Asha' });
  await expect(roleDialog.getByRole('radio')).toHaveCount(2);
  await expect(roleDialog).toContainText('an invitation for that place is still open');
  await roleDialog.getByRole('button', { name: 'Close' }).click();

  // The server has the last word: its refusal is shown inside the dialog that asked.
  state.invites = [];
  await section(page, 'Join requests').getByRole('button', { name: 'Refresh' }).click();
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  await dialog.getByRole('radio', { name: /^Care recipient/ }).check();
  await dialog.getByLabel('Relationship to recipient').fill('Self');
  state.refuse = 'CARE_RECIPIENT_EXISTS';
  await dialog.getByRole('button', { name: 'Create invitation' }).click();
  await expect(dialog.getByRole('alert')).toContainText('A circle has one care recipient');
  await expect(dialog.getByLabel('Relationship to recipient')).toHaveValue('Self');
});

for (const [title, over, note] of [
  ['a member holds the place', { members: [me, asha, aai] }, 'this one already has theirs'],
  [
    'the creator is the person receiving care',
    { consent: { authorityType: 'SELF', recordedAt: timestamp, recordedBy: userId } },
    'the person who created the circle for themselves',
  ],
])
  test('one care recipient: not offered when ' + title, async ({ page }) => {
    await openTeam(page, circle(over));
    await page.getByRole('button', { name: 'Invite', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Invite a member' });
    await expect(dialog.getByRole('radio', { name: /^Family member/ })).toBeVisible();
    await expect(dialog.getByRole('radio', { name: /^Care recipient/ })).toHaveCount(0);
    await expect(dialog).toContainText(note);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Actions for Asha' }).click();
    await page.getByRole('menuitem', { name: 'Change role' }).click();
    const roleDialog = page.getByRole('dialog', { name: 'Change role: Asha' });
    await expect(roleDialog.getByRole('radio', { name: /^Care recipient/ })).toHaveCount(0);
    await expect(roleDialog).toContainText(note);
  });

test('a role is changed in a dialog; removing and making an administrator ask first', async ({
  page,
}) => {
  const state = circle();
  await openTeam(page, state);
  await page.getByRole('button', { name: 'Actions for Asha' }).click();
  await page.getByRole('menuitem', { name: 'Change role' }).click();
  const roleDialog = page.getByRole('dialog', { name: 'Change role: Asha' });
  await expect(roleDialog.getByRole('radio', { name: /^Family member/ })).toBeChecked();
  // Nothing changed yet, so there is nothing to save.
  await expect(roleDialog.getByRole('button', { name: 'Save role' })).toBeDisabled();
  await roleDialog.getByRole('radio', { name: /^Caregiver/ }).check();
  await expect(roleDialog.getByLabel('Relationship to recipient')).toHaveCount(0);
  await roleDialog.getByRole('button', { name: 'Save role' }).click();
  await expect(roleDialog).toHaveCount(0);
  expect(state.calls[0]).toMatchObject({
    method: 'PATCH',
    path: base + '/members/' + asha.userId,
    body: { role: 'CAREGIVER' },
    version: '"1"',
  });
  await expect(page.getByText('Role saved for Asha.')).toBeVisible();
  await expect(row(page, 'Asha').locator('.team-row-meta')).toHaveText('Caregiver');
  // No second, generic message beside the one that names the person.
  await expect(page.getByText('Changes saved successfully.')).toHaveCount(0);

  // Make administrator: offered to a family member, after a question.
  state.members = state.members.map((m) =>
    m.userId === asha.userId ? { ...asha, version: 2 } : m,
  );
  await page.reload();
  await signIn(page);
  await goTo(page, 'Team');
  await page.getByRole('button', { name: 'Actions for Asha' }).click();
  await page.getByRole('menuitem', { name: 'Make administrator' }).click();
  const promote = page.getByRole('dialog', { name: 'Make Asha an administrator?' });
  await expect(promote).toContainText('You stay an administrator.');
  await promote.getByRole('button', { name: 'Cancel' }).click();
  expect(state.calls).toHaveLength(1);
  await page.getByRole('button', { name: 'Actions for Asha' }).click();
  await page.getByRole('menuitem', { name: 'Make administrator' }).click();
  await promote.getByRole('button', { name: 'Make administrator' }).click();
  await expect(page.getByText('Asha is now an administrator.')).toBeVisible();
  expect(state.calls[1]).toMatchObject({
    method: 'POST',
    path: base + '/transfer-admin',
    body: { userId: asha.userId },
  });
  await expect(row(page, 'Asha').locator('.team-row-meta')).toContainText('Primary admin');

  // Remove: the button of the question names the person.
  await page.getByRole('button', { name: 'Actions for Ravi' }).click();
  await page.getByRole('menuitem', { name: 'Remove from circle' }).click();
  const remove = page.getByRole('dialog', { name: 'Remove Ravi?' });
  await expect(remove).toContainText('loses access to this care circle at once');
  // The safe answer has focus, so Enter on the question changes nothing.
  await expect(remove.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(remove).toHaveCount(0);
  expect(state.calls).toHaveLength(2);
  await page.getByRole('button', { name: 'Actions for Ravi' }).click();
  await page.getByRole('menuitem', { name: 'Remove from circle' }).click();
  await remove.getByRole('button', { name: 'Remove Ravi' }).click();
  await expect(page.getByText('Ravi was removed from the circle.')).toBeVisible();
  expect(state.calls[2]).toMatchObject({
    method: 'DELETE',
    path: base + '/members/' + ravi.userId,
    version: '"1"',
  });
  await expect(row(page, 'Ravi')).toHaveCount(0);
  await expect(page.getByText('Removed successfully.')).toHaveCount(0);
});

test('invitations show who they are for, their use and their end; sharing, replacing and revoking', async ({
  page,
}) => {
  const state = circle({
    invites: [
      invitation(31, { email: 'sagar@example.test', needsApproval: false }),
      invitation(32, {
        role: 'CAREGIVER',
        relationLabel: undefined,
        maxUses: 5,
        usedCount: 2,
        expiresAt: inHours(20.5),
      }),
      invitation(33, { status: 'EXPIRED', expiresAt: inHours(-5), relationLabel: 'Uncle' }),
      invitation(34, { status: 'ACCEPTED', usedCount: 1, email: 'done@example.test' }),
      // Made by another administrator: only they can show its code.
      invitation(35, { relationLabel: 'Aunt', canRevealCode: false, canRotateCode: false }),
    ],
  });
  await openTeam(page, state);
  const origin = new URL(page.url()).origin;
  const invitations = section(page, 'Invitations');
  // Open ones first; the address of an emailed invitation is shown in full.
  await expect(invitations.locator('.team-row')).toHaveCount(3);
  const emailed = row(invitations, 'sagar@example.test');
  await expect(emailed).toContainText('Waiting to join');
  await expect(emailed).toContainText('Family member · Brother');
  await expect(emailed).toContainText('Expires in 2 days');
  await expect(emailed.getByRole('img')).toHaveCount(0);
  const shared = row(invitations, 'Caregiver');
  await expect(shared.getByRole('img', { name: '2 of 5 used' })).toBeVisible();
  await expect(shared.locator('.invite-expiry')).toHaveText('Expires in 20 hours');
  await expect(shared.locator('.invite-expiry')).toHaveClass(/soon/);
  // Someone else's invitation can be revoked, not shown.
  const theirs = row(invitations, 'Aunt');
  await expect(theirs.getByRole('button', { name: 'Share code' })).toHaveCount(0);
  await theirs.getByRole('button', { name: /^More actions for the invitation/ }).click();
  await expect(page.getByRole('menuitem')).toHaveText(['Revoke']);
  await page.keyboard.press('Escape');

  // "All" adds the used and the expired ones, which offer nothing.
  await invitations.getByRole('button', { name: 'All', exact: true }).click();
  await expect(invitations.locator('.team-row')).toHaveCount(5);
  await expect(row(invitations, 'done@example.test')).toContainText('Joined');
  await expect(row(invitations, 'Uncle')).toContainText('Expired');
  await expect(row(invitations, 'Uncle').getByRole('button')).toHaveCount(0);
  await invitations.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(invitations.locator('.team-row')).toHaveCount(3);

  // Share code asks the server for the code and shows it with its link.
  await emailed.getByRole('button', { name: 'Share code' }).click();
  const share = page.getByRole('dialog', { name: 'Share this invitation' });
  await expect(share).toContainText(
    'works only for the account with the address sagar@example.test',
  );
  await expect(share.getByLabel('Invitation link')).toHaveValue(origin + '/#invite=' + codeOf('r'));
  // An invitation by email belongs to one address: no QR code to scan in person.
  await expect(share.getByRole('img', { name: 'Invitation QR code' })).toHaveCount(0);
  await expect(share.getByRole('button', { name: 'Save as image' })).toHaveCount(0);
  await expect.poll(() => changes(state)).toEqual(['POST /invites/' + id(31) + '/reveal']);
  await share.getByRole('button', { name: 'Done' }).click();

  // Replace asks first, then shows the new code.
  await shared.getByRole('button', { name: /^More actions for the invitation/ }).click();
  await page.getByRole('menuitem', { name: 'Replace code' }).click();
  const replace = page.getByRole('dialog', { name: 'Replace this code?' });
  await expect(replace).toContainText(
    'Everyone who has the old code or link will need the new one',
  );
  await replace.getByRole('button', { name: 'Replace code' }).click();
  await expect(share.locator('code')).toHaveText(codeOf('n'));
  expect(state.calls[1]).toMatchObject({
    path: base + '/invites/' + id(32) + '/rotate',
    version: '"1"',
  });
  await share.getByRole('button', { name: 'Done' }).click();

  // Revoke asks first and names what stops working.
  await emailed.getByRole('button', { name: /^More actions for the invitation/ }).click();
  await page.getByRole('menuitem', { name: 'Revoke' }).click();
  const revoke = page.getByRole('dialog', { name: 'Revoke this invitation?' });
  await expect(revoke).toContainText('The link sent to sagar@example.test stops working');
  await revoke.getByRole('button', { name: 'Cancel' }).click();
  expect(state.calls).toHaveLength(2);
  await emailed.getByRole('button', { name: /^More actions for the invitation/ }).click();
  await page.getByRole('menuitem', { name: 'Revoke' }).click();
  await revoke.getByRole('button', { name: 'Revoke invitation' }).click();
  await expect(page.getByText('Invitation revoked.')).toBeVisible();
  expect(state.calls[2]).toMatchObject({ method: 'DELETE', path: base + '/invites/' + id(31) });
  await expect(emailed).toHaveCount(0);
  await noOverflow(page);
});

test('join requests: the number waiting is shown, approve acts at once, reject asks first', async ({
  page,
}) => {
  const state = circle({
    requests: [
      joinRequest(41, 'Nikhil'),
      joinRequest(42, 'Pooja'),
      joinRequest(43, 'Earlier', { status: 'REJECTED' }),
    ],
  });
  await openTeam(page, state);
  const requests = section(page, 'Join requests');
  await expect(requests.getByRole('heading')).toContainText('2 waiting');
  await expect(requests.locator('.team-row')).toHaveCount(2);
  await expect(row(requests, 'Nikhil')).toContainText('nikhil@example.test');
  await expect(row(requests, 'Nikhil')).toContainText('Waiting for you');
  // No internal identifier is shown for a person.
  await expect(requests).not.toContainText('Account ID');

  await requests.getByRole('button', { name: 'Approve Nikhil' }).click();
  await expect(page.getByText('Nikhil was approved and can open the circle now.')).toBeVisible();
  expect(state.calls[0]).toMatchObject({
    path: base + '/redemptions/' + id(41) + '/decision',
    body: { approve: true },
    version: '"1"',
  });
  await expect(row(requests, 'Nikhil')).toHaveCount(0);
  await expect(requests.getByRole('heading')).toContainText('1 waiting');
  // The person appears in the team.
  await expect(row(section(page, 'Care team'), 'Nikhil')).toBeVisible();

  await requests.getByRole('button', { name: 'Reject Pooja' }).click();
  const question = page.getByRole('dialog', { name: 'Reject this request?' });
  await expect(question).toContainText('Pooja is not added to the circle');
  await question.getByRole('button', { name: 'Cancel' }).click();
  expect(state.calls).toHaveLength(1);
  await requests.getByRole('button', { name: 'Reject Pooja' }).click();
  await question.getByRole('button', { name: 'Reject request' }).click();
  await expect(page.getByText('Request rejected.')).toBeVisible();
  expect(state.calls[1].body).toEqual({ approve: false });
  await expect(requests.getByText('No one is waiting')).toBeVisible();
  // Answered requests are one press away.
  await requests.getByRole('button', { name: 'All', exact: true }).click();
  await expect(requests.locator('.team-row')).toHaveCount(3);
  await expect(row(requests, 'Pooja')).toContainText('Rejected');
  await expect(row(requests, 'Pooja').getByRole('button')).toHaveCount(0);
  await noOverflow(page);
});

test('a circle of one invites from an empty team, and the lists say when they are empty', async ({
  page,
}) => {
  await openTeam(page, circle({ members: [me] }));
  await expect(page.getByText('1 person in this circle')).toBeVisible();
  await expect(page.getByText('It’s just you so far')).toBeVisible();
  await expect(page.getByText('No one is waiting')).toBeVisible();
  await expect(page.getByText('No open invitations')).toBeVisible();
  await page.getByRole('button', { name: 'Invite someone' }).click();
  await expect(page.getByRole('dialog', { name: 'Invite a member' })).toBeVisible();
});

test('keyboard: the invite dialog keeps focus, asks before discarding and hands focus back', async ({
  page,
}) => {
  const state = circle();
  await openTeam(page, state);
  const invite = page.getByRole('button', { name: 'Invite', exact: true });
  await invite.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Invite a member' });
  await expect(dialog).toBeVisible();
  // Arrow keys move between the roles.
  await dialog.getByRole('radio', { name: /^Family member/ }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('radio', { name: /^Caregiver/ })).toBeChecked();
  await page.keyboard.press('ArrowUp');
  // Nothing typed: Escape closes at once and focus returns to the button.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(invite).toBeFocused();

  // Something typed: Escape asks first.
  await page.keyboard.press('Enter');
  await dialog.getByLabel('Relationship to recipient').fill('Neighbour');
  await page.keyboard.press('Escape');
  const discard = page.getByRole('dialog', { name: 'Discard changes?' });
  await discard.getByRole('button', { name: 'Keep editing' }).click();
  await expect(dialog.getByLabel('Relationship to recipient')).toHaveValue('Neighbour');
  await page.keyboard.press('Escape');
  await discard.getByRole('button', { name: 'Discard changes' }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.calls).toEqual([]);
});

test('an answer that never arrives: the same request is sent again, not a second one', async ({
  page,
}) => {
  const state = circle({ requests: [joinRequest(41, 'Nikhil')] });
  // The server is reachable; only this one answer is lost. (With no server at all the app goes
  // offline and shows the read-only team, which the offline tests cover.)
  await page.route('**/health/live', (route) => route.fulfill({ json: { status: 'ok' } }));
  await openTeam(page, state);
  state.refuse = 'LOST';
  await page.getByRole('button', { name: 'Approve Nikhil' }).click();
  const banner = page.getByRole('alert').filter({ hasText: 'The last change was not confirmed' });
  await expect(banner).toBeVisible();
  // Until it is settled nothing else can be started.
  await expect(page.getByRole('button', { name: 'Invite', exact: true })).toBeDisabled();
  await banner.getByRole('button', { name: 'Try again' }).click();
  await expect(banner).toHaveCount(0);
  await expect(page.getByText('Done. The change went through.')).toBeVisible();
  expect(state.calls).toHaveLength(2);
  expect(state.calls[1].key).toBe(state.calls[0].key);
  expect(state.calls[1].body).toEqual({ approve: true });
  await expect(row(section(page, 'Care team'), 'Nikhil')).toBeVisible();
});

// ---- Invitation links ----

const linkCode = 'Lk-_' + 'x'.repeat(39);
const keptLink = (page) =>
  page.evaluate(() => globalThis.sessionStorage.getItem('ovi.invite-link'));

test('an invitation link opened signed out: the code leaves the address, waits through sign-in, and joins with one press', async ({
  page,
}) => {
  const state = circle({ joined: false, accept: 'PENDING_APPROVAL' });
  await mock(page, state);
  await page.goto('/#invite=' + linkCode);
  await expect(page.getByText('You have an invitation to a care circle.')).toBeVisible();
  // The code is not left in the address bar.
  expect(new URL(page.url()).hash).toBe('');
  expect(await keptLink(page)).toBe(linkCode);
  // It survives a reload of the tab.
  await page.reload();
  await expect(page.getByText('You have an invitation to a care circle.')).toBeVisible();

  await signIn(page);
  // No first-choice screen and no code field: one button.
  await expect(page.getByRole('heading', { name: 'Join a care circle' })).toBeVisible();
  await expect(page.getByText('You opened an invitation link')).toBeVisible();
  await expect(page.getByLabel('Invitation code')).toHaveCount(0);
  expect(state.calls).toEqual([]);
  await page.getByRole('button', { name: 'Join circle' }).click();
  await expect.poll(() => state.calls.length).toBe(1);
  expect(state.calls[0]).toMatchObject({ path: '/invites/accept', body: { token: linkCode } });
  // A shared code: the request waits for an administrator.
  await expect(page.getByRole('heading', { name: 'Your request has been sent' })).toBeVisible();
  // Used once, the code is forgotten.
  expect(await keptLink(page)).toBe(null);
});

test('an invitation link opened while signed in goes to the join view and, sent by email, joins at once', async ({
  page,
}) => {
  const state = circle();
  await openTeam(page, state);
  // Opening the link in the same tab arrives as a new fragment.
  await page.evaluate((code) => {
    globalThis.location.hash = '#invite=' + code;
  }, linkCode);
  await expect(page.getByRole('heading', { name: 'Join a care circle' })).toBeVisible();
  // The code leaves the address; what stays is the join view's own address (UI/UX step 19).
  await expect.poll(() => new URL(page.url()).hash).toBe('#/join');
  await expect(page.getByLabel('Invitation code')).toHaveCount(0);
  await page.getByRole('button', { name: 'Join circle' }).click();
  // Joined at once: the circle opens on Overview and the join view is gone (which circle opens
  // when the person has several is tested in page-addresses.spec.mjs).
  await expect(page.getByText('Invitation accepted.', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Join a care circle' })).toHaveCount(0);
  expect(state.calls[0]).toMatchObject({ path: '/invites/accept', body: { token: linkCode } });
  expect(await keptLink(page)).toBe(null);
});

test('a link that does not work for this account says why; another code can be typed, or the link set aside', async ({
  page,
}) => {
  const state = circle({ joined: false, accept: 'INVITE_NOT_FOUND' });
  await mock(page, state);
  await page.goto('/#invite=' + linkCode);
  await signIn(page);
  await page.getByRole('button', { name: 'Join circle' }).click();
  await expect(
    page.getByText('One sent by email works only for the account with that email address'),
  ).toBeVisible();
  // The link is still there to try again, for example after signing in to the right account.
  expect(await keptLink(page)).toBe(linkCode);
  await page.getByRole('button', { name: 'Enter a different code' }).click();
  await expect(page.getByLabel('Invitation code')).toHaveValue('');
  expect(await keptLink(page)).toBe(null);
  await page.getByRole('button', { name: 'Back to options' }).click();
  await expect(
    page.getByRole('heading', { name: 'How would you like to get started?' }),
  ).toBeVisible();
});

test('an address that is not an invitation link is left alone', async ({ page }) => {
  const state = circle({ joined: false });
  await mock(page, state);
  for (const hash of ['#invite=too-short', '#invite=' + linkCode + '&x=1', '#other']) {
    await page.goto('/' + hash);
    await page.reload();
    await expect(page.getByLabel('Email address')).toBeVisible();
    await expect(page.getByText('You have an invitation to a care circle.')).toHaveCount(0);
    expect(await keptLink(page)).toBe(null);
  }
});
