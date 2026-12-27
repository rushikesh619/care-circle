import { expect, test } from '@playwright/test';

// The emergency contact editor on Today (UI/UX step 21): the order contacts are called in is
// set with "Move up" and "Move down", and the number a contact's Call button uses with "Make
// default". Every API call is mocked; the mock keeps the contacts and applies each save.
function error(route, status, code) {
  return route.fulfill({
    status,
    json: { error: { code, message: code, details: {}, requestId: 'synthetic-qa' } },
  });
}
const id = (n) => String(n).padStart(24, '0');
const userId = id(1),
  groupId = id(2),
  timestamp = '2026-12-09T12:00:00Z';
const token =
  'test.' +
  Buffer.from(
    JSON.stringify({ sub: userId, sid: userId, exp: Math.floor(Date.now() / 1000) + 900 }),
  ).toString('base64url') +
  '.test';
const contact = (n, name, category, phone, priority, extra = {}) => ({
  id: id(n),
  name,
  category,
  phone,
  priority,
  ...extra,
});
const newState = (role = 'PRIMARY_ADMIN') => ({
  saves: [],
  group: {
    id: groupId,
    version: 1,
    membershipVersion: 1,
    name: 'Synthetic QA circle',
    timezone: 'Asia/Kolkata',
    recipient: { name: 'Fictional recipient' },
    emergencyContacts: [
      contact(41, 'Asha', 'FAMILY', '+919876543210', 1, { otherPhones: ['+91 20 24567890'] }),
      contact(42, 'Dr Rao', 'DOCTOR', '+91 20 26123456', 2),
      contact(43, 'Vikram', 'FAMILY', '+919000000003', 3),
    ],
    role,
    updatedAt: timestamp,
  },
});

/** Signs in to one care circle in the real flow, where numbers are Indian and can be dialled. */
async function workspace(page, state) {
  await page.route('**/health/live', (route) =>
    route.fulfill({ json: { status: 'ok', dataMode: 'real' } }),
  );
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
      return route.fulfill({ json: { items: [state.group], nextCursor: null } });
    if (path === '/groups/' + groupId + '/snapshot')
      return route.fulfill({
        json: {
          snapshotId: '11111111-1111-4111-8111-111111111111',
          serverTime: new Date().toISOString(),
          group: state.group,
          tasks: [],
          medications: [],
          doseLogs: [],
          truncated: false,
          members: [{ userId, name: 'QA user', role: state.group.role, version: 1 }],
        },
      });
    if (path === '/groups/' + groupId + '/emergency-contacts' && method === 'PUT') {
      const body = request.postDataJSON();
      state.saves.push({ body, ifMatch: request.headers()['if-match'] ?? null });
      // As the server does: saved in the order of their priority, ids kept.
      state.group = {
        ...state.group,
        version: state.group.version + 1,
        emergencyContacts: [...body.contacts]
          .sort((a, b) => a.priority - b.priority)
          .map((c, i) => ({ ...c, id: c.id ?? id(60 + i), verifiedAt: null })),
      };
      return route.fulfill({ json: state.group });
    }
    if (path === '/groups/' + groupId + '/sync-status')
      return route.fulfill({ json: { membershipVersion: 1, revision: null } });
    if (method === 'GET' && path.startsWith('/groups/' + groupId + '/'))
      return route.fulfill({ json: { items: [], nextCursor: null } });
    if (path === '/notifications/unread-count')
      return route.fulfill({ json: { count: 0, capped: false } });
    if (path === '/auth/mfa/recovery-codes' && method === 'GET')
      return route.fulfill({ json: { remaining: 10, createdAt: timestamp } });
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
  await page.goto('/');
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('a-long-unique-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
}
const editor = (page) => page.locator('details.profile-editor');
const openEditor = (page) => page.getByText('Edit recipient and emergency contacts').click();
const names = (page) => editor(page).getByLabel('Name', { exact: true });
const contactBox = (page, n) =>
  editor(page).getByRole('group', { name: 'Contact ' + n, exact: true });
const firstToCall = (page) =>
  page
    .getByRole('article', { name: 'Fictional recipient' })
    .getByRole('list', { name: 'First to call' })
    .getByRole('listitem');

test('contacts are moved up and down; focus and a spoken note follow; the order is saved', async ({
  page,
}) => {
  const state = newState();
  await workspace(page, state);
  await expect(firstToCall(page).locator('strong')).toHaveText(['Asha', 'Dr Rao']);
  await openEditor(page);
  await expect(
    editor(page).getByText(
      'Contacts are called in this order, and the Today page shows the first two.',
    ),
  ).toBeVisible();
  await expect(names(page)).toHaveCount(3);
  // The first cannot go up and the last cannot go down.
  await expect(page.getByRole('button', { name: 'Move contact 1 (Asha) up' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Move contact 3 (Vikram) down' })).toBeDisabled();
  // Nothing changed yet: nothing to save.
  await expect(page.getByRole('button', { name: 'Save contacts' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Move contact 3 (Vikram) up' }).click();
  await expect(names(page).nth(0)).toHaveValue('Asha');
  await expect(names(page).nth(1)).toHaveValue('Vikram');
  await expect(names(page).nth(2)).toHaveValue('Dr Rao');
  // Focus stays on the same button of the contact that moved, so it can be pressed again.
  await expect(page.getByRole('button', { name: 'Move contact 2 (Vikram) up' })).toBeFocused();
  await expect(editor(page).getByText('Vikram is now contact 2 of 3.')).toBeAttached();
  await page.keyboard.press('Enter');
  await expect(names(page).nth(0)).toHaveValue('Vikram');
  // At the top "Move up" is no longer there to press: focus is on "Move down".
  await expect(page.getByRole('button', { name: 'Move contact 1 (Vikram) down' })).toBeFocused();
  await expect(editor(page).getByText('Vikram is now contact 1 of 3.')).toBeAttached();
  await page.getByRole('button', { name: 'Move contact 2 (Asha) down' }).click();
  await expect(page.getByRole('button', { name: 'Move contact 3 (Asha) up' })).toBeFocused();

  // Until it is saved, Today still shows the saved order.
  await expect(firstToCall(page).locator('strong')).toHaveText(['Asha', 'Dr Rao']);
  await page.getByRole('button', { name: 'Save contacts' }).click();
  await expect(editor(page).getByText('Saved successfully.', { exact: true })).toBeVisible();
  expect(state.saves).toHaveLength(1);
  expect(state.saves[0].ifMatch).toBe('"1"');
  expect(state.saves[0].body.contacts.map((c) => [c.id, c.name, c.priority])).toEqual([
    [id(43), 'Vikram', 1],
    [id(42), 'Dr Rao', 2],
    [id(41), 'Asha', 3],
  ]);
  // The numbers went with their contact.
  expect(state.saves[0].body.contacts[2]).toMatchObject({
    phone: '+919876543210',
    otherPhones: ['+91 20 24567890'],
  });
  await expect(firstToCall(page).locator('strong')).toHaveText(['Vikram', 'Dr Rao']);
  await expect(page.getByRole('button', { name: 'Save contacts' })).toHaveCount(0);
});

test('"Make default" puts another number on the Call button', async ({ page }) => {
  const state = newState();
  await workspace(page, state);
  await expect(
    firstToCall(page).nth(0).getByRole('link', { name: 'Call Asha on +91 98765 43210' }),
  ).toBeVisible();
  await openEditor(page);
  const asha = contactBox(page, 1);
  await expect(
    asha.getByText(
      'The Call button uses the first number. To use another one, press “Make default” beside it.',
    ),
  ).toBeVisible();
  // A contact with one number has nothing to choose.
  await expect(contactBox(page, 2).getByRole('button', { name: /^Make / })).toHaveCount(0);

  await asha.getByRole('button', { name: 'Make Phone 2 the default number' }).click();
  // The two numbers changed places: the landline is first, the mobile second.
  await expect(asha.getByLabel('Phone type', { exact: true })).toHaveValue('LANDLINE');
  await expect(asha.getByLabel('Phone landline number')).toHaveValue('2456 7890');
  await expect(asha.getByLabel('Phone 2 type')).toHaveValue('MOBILE');
  await expect(asha.getByLabel('Phone 2 mobile number')).toHaveValue('9876543210');

  // A number that is still being typed cannot be the default.
  await asha.getByRole('button', { name: '+ Add another number' }).click();
  await expect(asha.getByRole('button', { name: 'Make Phone 3 the default number' })).toHaveCount(
    0,
  );
  await asha.getByLabel('Phone 3 mobile number').fill('9000000009');
  await expect(asha.getByRole('button', { name: 'Make Phone 3 the default number' })).toBeVisible();

  await page.getByRole('button', { name: 'Save contacts' }).click();
  await expect(editor(page).getByText('Saved successfully.', { exact: true })).toBeVisible();
  expect(state.saves).toHaveLength(1);
  expect(state.saves[0].body.contacts[0]).toMatchObject({
    id: id(41),
    name: 'Asha',
    phone: '+91 20 24567890',
    otherPhones: ['+919876543210', '+919000000009'],
    priority: 1,
  });
  // Today's card calls the new default, and says how many more numbers there are.
  const first = firstToCall(page).nth(0);
  await expect(first.getByRole('link', { name: 'Call Asha on 020 2456 7890' })).toHaveAttribute(
    'href',
    'tel:+912024567890',
  );
  await expect(first).toContainText('2 more numbers in the emergency view');
  expect(
    await page.evaluate(() => globalThis.document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize().width);
});

test('a single contact has no order to change', async ({ page }) => {
  const state = newState();
  state.group.emergencyContacts = state.group.emergencyContacts.slice(0, 1);
  await workspace(page, state);
  await openEditor(page);
  await expect(names(page)).toHaveCount(1);
  await expect(editor(page).getByRole('button', { name: /^Move contact/ })).toHaveCount(0);
  await expect(editor(page).getByText(/Contacts are called in this order/)).toHaveCount(0);
});
