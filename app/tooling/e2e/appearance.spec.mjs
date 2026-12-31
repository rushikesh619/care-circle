import { expect, test } from '@playwright/test';
import { openSection, openSettings } from './shell-actions.mjs';

// Dark mode (UI/UX step 25): Settings → Appearance offers Same as device, Light and Dark, kept on
// this device. Every API call is mocked.
function error(route, status, code) {
  return route.fulfill({
    status,
    json: { error: { code, message: code, details: {}, requestId: 'synthetic-qa' } },
  });
}
const userId = '000000000000000000000001',
  groupId = '000000000000000000000002',
  timestamp = '2026-12-09T12:00:00Z';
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

/**
 * Signs in. `here`: on the sign-in screen already on screen, without loading the page again
 * (WebKit under Playwright can crash on a page load straight after a reload).
 */
async function signIn(page, here = false) {
  if (!here) await page.goto('/');
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
}
const theme = (page) => page.evaluate(() => globalThis.document.documentElement.dataset.theme);
const background = (page, selector) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => globalThis.getComputedStyle(el).backgroundColor);
const barColour = (page) => page.locator('meta[name="theme-color"]').getAttribute('content');
const choice = (page, name) => page.getByRole('radio', { name, exact: true });
const LIGHT_CANVAS = 'rgb(245, 247, 250)',
  DARK_CANVAS = 'rgb(10, 13, 18)';

test('"Same as device" is the default and follows the device when it changes', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await mock(page, circle());
  await page.goto('/');
  // The sign-in screen follows the device before anyone has chosen.
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  expect(await theme(page)).toBe('dark');
  expect(await background(page, 'html')).toBe(DARK_CANVAS);
  await signIn(page);
  await openSettings(page, 'Appearance');
  await expect(page.getByRole('heading', { name: 'Appearance', exact: true })).toBeVisible();
  await expect(choice(page, 'Same as device')).toBeChecked();
  await expect(
    page.getByText('Follows this device, which is set to dark now.', { exact: true }),
  ).toBeVisible();
  expect(await barColour(page)).toBe('#0a0d12');
  const darkCard = await background(page, '.card');

  // The device switches to light, for example in the morning: the page follows at once.
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(() => theme(page)).toBe('light');
  await expect(
    page.getByText('Follows this device, which is set to light now.', { exact: true }),
  ).toBeVisible();
  expect(await background(page, 'html')).toBe(LIGHT_CANVAS);
  expect(await background(page, '.card')).not.toBe(darkCard);
  expect(await barColour(page)).toBe('#087b70');
  expect(await page.evaluate(() => globalThis.localStorage.getItem('ovi.theme.v1'))).toBeNull();
});

test('Light or Dark wins over the device, applies at once and is kept after a reload', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await mock(page, circle());
  await signIn(page);
  await openSettings(page, 'Appearance');
  await choice(page, 'Light').check();
  expect(await theme(page)).toBe('light');
  await expect(page.getByText('Light colours on this device.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => globalThis.localStorage.getItem('ovi.theme.v1'))).toBe('light');

  await page.emulateMedia({ colorScheme: 'light' });
  await choice(page, 'Dark').check();
  expect(await theme(page)).toBe('dark');
  expect(await background(page, 'html')).toBe(DARK_CANVAS);
  await expect(page.getByText('Dark colours on this device.', { exact: true })).toBeVisible();

  // After a reload the session is gone here (the mock refuses it), and the sign-in screen is dark.
  await page.evaluate(() => globalThis.location.reload());
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  expect(await theme(page)).toBe('dark');
  await signIn(page, true);
  await openSettings(page, 'Appearance');
  await expect(choice(page, 'Dark')).toBeChecked();
  await openSection(page, 'Profile');
  expect(await background(page, '.card')).not.toBe('rgb(255, 255, 255)');
});

test('a choice made in another tab applies here too', async ({ context, page }) => {
  await mock(page, circle());
  await signIn(page);
  expect(await theme(page)).toBe('light');
  const other = await context.newPage();
  await mock(other, circle());
  await signIn(other);
  await openSettings(other, 'Appearance');
  await choice(other, 'Dark').check();
  await expect.poll(() => theme(page)).toBe('dark');
  await other.close();
});

test('when the browser will not keep the choice, it still applies and says so', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const keep = globalThis.Storage.prototype.setItem;
    globalThis.Storage.prototype.setItem = function (key, value) {
      if (key === 'ovi.theme.v1') throw new globalThis.DOMException('Blocked', 'SecurityError');
      return keep.call(this, key, value);
    };
  });
  await mock(page, circle());
  await signIn(page);
  await openSettings(page, 'Appearance');
  await choice(page, 'Dark').check();
  expect(await theme(page)).toBe('dark');
  await expect(
    page.getByText('This browser would not keep the choice. It applies until this page is closed.'),
  ).toBeVisible();
});
