import { expect, test } from '@playwright/test';

// "Getting started" on Overview (UI/UX step 15): four items that tick themselves from the
// records on the page, each with a button that goes and does it. Every API call is mocked.
function error(route, status, code) {
  return route.fulfill({
    status,
    json: { error: { code, message: code, details: {}, requestId: 'synthetic-qa' } },
  });
}
const userId = '000000000000000000000001',
  groupId = '000000000000000000000002',
  timestamp = '2026-12-09T12:00:00Z',
  memoryKey = 'ovi.getting-started.v1:' + userId + ':' + groupId;
const token =
  'test.' +
  Buffer.from(
    JSON.stringify({ sub: userId, sid: userId, exp: Math.floor(Date.now() / 1000) + 900 }),
  ).toString('base64url') +
  '.test';
const member = (n, name, role) => ({
  userId: String(n).padStart(24, '0'),
  name,
  role,
  version: 1,
});
const contact = {
  id: '000000000000000000000041',
  name: 'Fictional contact',
  category: 'FAMILY',
  phone: '+12025550123',
  priority: 1,
};

/** Mocks one circle. `state` holds the role, the members and the contacts its records show. */
async function mock(page, state) {
  const group = () => ({
    id: groupId,
    version: 1,
    membershipVersion: 1,
    name: 'Synthetic QA circle',
    timezone: 'Asia/Kolkata',
    recipient: { name: 'Fictional recipient' },
    emergencyContacts: state.contacts,
    role: state.role,
    updatedAt: timestamp,
  });
  await page.route('**/api/v2/**', async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname.replace('/api/v2', ''),
      method = request.method();
    if (path === '/auth/refresh') return error(route, 401, 'SESSION_REVOKED');
    if (path === '/auth/login')
      return route.fulfill({
        json: {
          accessToken: token,
          expiresIn: 900,
          user: { id: userId, name: 'QA user', timezone: 'Asia/Kolkata', mfaEnabled: true },
        },
      });
    if (path === '/groups' && method === 'GET')
      return route.fulfill({ json: { items: [group()], nextCursor: null } });
    if (path === '/groups/' + groupId + '/snapshot')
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
        },
      });
    // The lists the Medications, Handovers and Team pages load: all empty.
    if (method === 'GET' && path.startsWith('/groups/' + groupId + '/'))
      return route.fulfill({ json: { items: [], nextCursor: null } });
    if (path === '/notifications/unread-count') return route.fulfill({ json: { count: 0 } });
    if (path === '/auth/mfa/recovery-codes' && method === 'GET')
      return route.fulfill({ json: { remaining: 10, createdAt: timestamp } });
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
}
const circle = (over = {}) => ({
  role: 'PRIMARY_ADMIN',
  members: [member(1, 'QA user', 'PRIMARY_ADMIN')],
  contacts: [],
  ...over,
});

async function signIn(page) {
  await page.goto('/');
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
}
const list = (page) => page.getByRole('region', { name: 'Getting started' });
const overview = (page) =>
  page
    .getByRole('navigation', { name: 'Care workspace' })
    .getByRole('button', { name: 'Overview', exact: true });

test('the administrator of a new circle is shown four things to do, each leading to its place', async ({
  page,
}) => {
  await mock(page, circle());
  await signIn(page);
  const start = list(page);
  await expect(start.getByText('0 of 4 done', { exact: true })).toBeVisible();
  await expect(start.getByRole('progressbar')).toHaveAccessibleName('Getting started: 0 of 4 done');
  await expect(start.getByRole('listitem').locator('strong')).toHaveText([
    'Add emergency contacts',
    'Add a medicine',
    'Invite family or a caregiver',
    'Plan a handover',
  ]);
  // It is the first thing on Overview, above the day's cards.
  const listBox = await start.boundingBox(),
    counts = await page.locator('.today').boundingBox();
  expect(listBox.y + listBox.height).toBeLessThanOrEqual(counts.y);

  // Contacts are edited on Overview itself: the editor opens.
  await start.getByRole('button', { name: 'Set up contacts' }).click();
  await expect(page.getByRole('button', { name: 'Save profile' })).toBeVisible();

  // A medicine: the Medications page opens on its form.
  await start.getByRole('button', { name: 'Add a medicine' }).click();
  await expect(page.getByRole('heading', { name: 'Medications', exact: true })).toBeVisible();
  const medicine = page.getByRole('dialog', { name: 'New medicine' });
  await expect(medicine).toBeVisible();
  await medicine.getByRole('button', { name: 'Close' }).first().click();
  await expect(medicine).toHaveCount(0);

  // A handover: the same, on Handovers.
  await overview(page).click();
  await list(page).getByRole('button', { name: 'Plan a handover' }).click();
  await expect(page.getByRole('heading', { name: 'Handovers', exact: true })).toBeVisible();
  const handover = page.getByRole('dialog', { name: 'New handover' });
  await expect(handover).toBeVisible();
  await handover.getByRole('button', { name: 'Close' }).first().click();
  await expect(handover).toHaveCount(0);

  // Inviting is on the Team page.
  await overview(page).click();
  await list(page).getByRole('button', { name: 'Invite someone' }).click();
  const invite = page.getByRole('dialog', { name: 'Invite a member' });
  await expect(invite).toBeVisible();
  await invite.getByRole('button', { name: 'Close' }).click();
  await expect(invite).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Care team' })).toBeVisible();

  // The form was asked for once: going to Medications by the menu opens no form.
  await page
    .getByRole('navigation', { name: 'Care workspace' })
    .getByRole('button', { name: 'Medications', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Medications', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('items tick themselves from the records, and one seen done stays done on this device', async ({
  page,
}) => {
  const state = circle({
    members: [member(1, 'QA user', 'PRIMARY_ADMIN'), member(9, 'QA helper', 'CAREGIVER')],
    contacts: [contact],
  });
  await mock(page, state);
  await signIn(page);
  const start = list(page);
  await expect(start.getByText('2 of 4 done', { exact: true })).toBeVisible();
  const items = start.getByRole('listitem');
  // A done item says so in words and has no button; the others keep theirs.
  await expect(items.nth(0).locator('strong')).toHaveText('Done: Add emergency contacts');
  await expect(items.nth(0).getByRole('button')).toHaveCount(0);
  await expect(items.nth(2).locator('strong')).toHaveText('Done: Invite family or a caregiver');
  await expect(items.nth(1).getByRole('button', { name: 'Add a medicine' })).toBeVisible();
  await expect(items.nth(3).getByRole('button', { name: 'Plan a handover' })).toBeVisible();
  // The device remembers ids only: no name, no contact, nothing typed.
  await expect
    .poll(() => page.evaluate((key) => globalThis.localStorage.getItem(key), memoryKey))
    .toBe('{"hidden":false,"done":["contacts","invite"]}');

  // The helper leaves and the contact is removed: what was done once is not asked for again.
  state.members = [member(1, 'QA user', 'PRIMARY_ADMIN')];
  state.contacts = [];
  await page.reload();
  await signIn(page);
  await expect(list(page).getByText('2 of 4 done', { exact: true })).toBeVisible();
  await expect(list(page).getByRole('listitem').nth(2).locator('strong')).toHaveText(
    'Done: Invite family or a caregiver',
  );
});

test('the list can be folded away and brought back, and goes when all four are done', async ({
  page,
}) => {
  // Three sign-ins with two reloads: in the full regression's four browsers this ran past 30 s.
  test.setTimeout(90000);
  await mock(page, circle());
  await signIn(page);
  await list(page).getByRole('button', { name: 'Hide the list' }).click();
  // Folded: one line that still says where things stand.
  await expect(list(page).getByRole('listitem')).toHaveCount(0);
  await expect(list(page).getByText('0 of 4 done', { exact: true })).toBeVisible();
  // It stays folded after a reload on this device.
  await page.reload();
  await signIn(page);
  await expect(list(page).getByRole('listitem')).toHaveCount(0);
  await list(page).getByRole('button', { name: 'Show the list' }).click();
  await expect(list(page).getByRole('listitem')).toHaveCount(4);
  expect(await page.evaluate((key) => globalThis.localStorage.getItem(key), memoryKey)).toBe(
    '{"hidden":false,"done":[]}',
  );

  // With all four done there is nothing left to show.
  await page.evaluate(
    (key) =>
      globalThis.localStorage.setItem(
        key,
        JSON.stringify({ hidden: false, done: ['contacts', 'medicine', 'invite', 'handover'] }),
      ),
    memoryKey,
  );
  await page.reload();
  await signIn(page);
  await expect(page.locator('.today')).toBeVisible();
  await expect(list(page)).toHaveCount(0);
});

for (const role of ['FAMILY_MEMBER', 'CAREGIVER'])
  test(
    'someone who joined as ' + role + ' is not given the circle’s to-do list',
    async ({ page }) => {
      await mock(
        page,
        circle({
          role,
          members: [member(8, 'QA admin', 'PRIMARY_ADMIN'), member(1, 'QA user', role)],
        }),
      );
      await signIn(page);
      await expect(page.locator('.today')).toBeVisible();
      await expect(list(page)).toHaveCount(0);
      await expect(page.getByText('Getting started')).toHaveCount(0);
    },
  );
