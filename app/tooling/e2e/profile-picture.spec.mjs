import { expect, test } from '@playwright/test';
import { LANDSCAPE_PHOTO, SAMPLE_PICTURE, TINY_PICTURE } from '../../qa/sample-picture.mjs';
import { goTo, openSettings } from './shell-actions.mjs';

// Profile pictures (owner decisions, 31 December 2026): each member's own picture, chosen in
// Settings → Profile and fitted into a round frame by moving and zooming; shown in place of the
// initial to the people who may see it. Every API call is mocked.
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
const member = (n, name, role, pictureVersion) => ({
  userId: id(n),
  name,
  role,
  version: 1,
  ...(pictureVersion ? { pictureVersion } : {}),
});

/**
 * Mocks one circle. `state.account` is the signed-in account as the server holds it,
 * `state.pictures` the pictures it would answer with (by user id), `state.reads` and
 * `state.saved` what the page asked for and sent.
 */
async function mock(page, state) {
  const group = {
    id: groupId,
    version: 1,
    membershipVersion: 1,
    name: 'Synthetic QA circle',
    timezone: 'Asia/Kolkata',
    recipient: { name: 'Fictional recipient' },
    emergencyContacts: [],
    role: 'PRIMARY_ADMIN',
    updatedAt: timestamp,
  };
  await page.route('**/api/v2/**', async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname.replace('/api/v2', ''),
      method = request.method();
    if (path === '/auth/refresh') return error(route, 401, 'SESSION_REVOKED');
    if (path === '/auth/login')
      return route.fulfill({
        json: { accessToken: token, expiresIn: 900, user: state.account },
      });
    if (path === '/account/picture' && method === 'PUT') {
      const { image } = request.postDataJSON();
      state.saved.push(image);
      if (state.refuse) return error(route, state.refuse[0], state.refuse[1]);
      state.account = { ...state.account, pictureVersion: state.saved.length };
      // The list of members says who has a picture, as the server's does.
      state.members = state.members.map((m) =>
        m.userId === userId ? { ...m, pictureVersion: state.saved.length } : m,
      );
      return route.fulfill({ json: state.account });
    }
    if (path === '/account/picture' && method === 'DELETE') {
      state.removed += 1;
      const { pictureVersion: _gone, ...rest } = state.account;
      state.account = rest;
      state.members = state.members.map(({ pictureVersion: _was, ...m }) =>
        m.userId === userId ? m : { ...m, ...(_was ? { pictureVersion: _was } : {}) },
      );
      return route.fulfill({ json: state.account });
    }
    const picture = /^\/users\/([0-9a-f]{24})\/picture$/.exec(path);
    if (picture) {
      state.reads.push(picture[1]);
      const held = state.pictures[picture[1]];
      return held
        ? route.fulfill({ json: { userId: picture[1], version: held.version, image: held.image } })
        : error(route, 404, 'RESOURCE_NOT_FOUND');
    }
    if (path === '/groups' && method === 'GET')
      return route.fulfill({ json: { items: [group], nextCursor: null } });
    if (path === '/groups/' + groupId + '/snapshot')
      return route.fulfill({
        json: {
          snapshotId: '11111111-1111-4111-8111-111111111111',
          serverTime: timestamp,
          group,
          tasks: [],
          medications: [],
          doseLogs: [],
          truncated: false,
          members: state.members,
        },
      });
    if (path === '/groups/' + groupId + '/members')
      return route.fulfill({ json: { items: state.members, nextCursor: null } });
    if (path === '/groups/' + groupId + '/redemptions')
      return route.fulfill({ json: { items: state.requests, nextCursor: null } });
    if (method === 'GET' && path.startsWith('/groups/' + groupId + '/'))
      return route.fulfill({ json: { items: [], nextCursor: null } });
    if (path === '/notifications/unread-count') return route.fulfill({ json: { count: 0 } });
    if (path === '/auth/mfa/recovery-codes' && method === 'GET')
      return route.fulfill({ json: { remaining: 10, createdAt: timestamp } });
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
}
const newState = (over = {}) => ({
  account: { id: userId, name: 'QA user', timezone: 'Asia/Kolkata', mfaEnabled: true },
  members: [member(1, 'QA user', 'PRIMARY_ADMIN')],
  requests: [],
  pictures: {},
  reads: [],
  saved: [],
  removed: 0,
  refuse: null,
  ...over,
});
async function signIn(page) {
  await page.goto('/');
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
}
const file = (name, mimeType, base64) => ({
  name,
  mimeType,
  buffer: Buffer.from(base64, 'base64'),
});
const photo = file('holiday.jpg', 'image/jpeg', LANDSCAPE_PHOTO);
const card = (page) => page.locator('.profile-picture');
const choose = (page, chosen) =>
  card(page).locator('input[type="file"]').first().setInputFiles(chosen);
const cropper = (page) => page.getByRole('dialog', { name: 'Position your picture' });
const accountAvatar = (page) => page.locator('.account-menu .avatar');

/** Size of a saved picture and the colour at its left and right edge, read in the page. */
const look = (page, image) =>
  page.evaluate(async (base64) => {
    const picture = new globalThis.Image();
    picture.src = 'data:image/jpeg;base64,' + base64;
    await picture.decode();
    const canvas = globalThis.document.createElement('canvas');
    canvas.width = picture.naturalWidth;
    canvas.height = picture.naturalHeight;
    const context = canvas.getContext('2d');
    context.drawImage(picture, 0, 0);
    const at = (x) => {
      const [r, g, b] = context.getImageData(x, canvas.height / 2, 1, 1).data;
      return r > 200 && b < 90 ? 'orange' : r < 90 && g > 110 && b > 110 ? 'teal' : 'other';
    };
    return { side: [canvas.width, canvas.height], left: at(12), right: at(canvas.width - 12) };
  }, image);
const noOverflow = (page) =>
  expect
    .poll(() =>
      page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1,
      ),
    )
    .toBe(true);

test('a photo is chosen, fitted into the round frame and saved as a small square picture', async ({
  page,
}) => {
  const state = newState();
  await mock(page, state);
  await signIn(page);
  await openSettings(page, 'Profile');
  await expect(page.getByRole('heading', { name: 'Your picture' })).toBeVisible();
  // Without a picture: the first letter of the name, and nothing to remove.
  await expect(card(page).locator('.avatar-large')).toHaveText('Q');
  await expect(card(page).getByRole('button', { name: 'Choose a picture' })).toBeVisible();
  await expect(card(page).getByRole('button', { name: 'Remove picture' })).toHaveCount(0);
  await noOverflow(page);

  await choose(page, photo);
  const dialog = cropper(page);
  await expect(dialog.getByRole('img', { name: /Your photo in the round frame/ })).toBeVisible();
  await expect(dialog.getByLabel('Zoom')).toHaveValue('1');
  await noOverflow(page);
  await dialog.getByRole('button', { name: 'Save picture' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Profile picture saved.')).toBeVisible();

  // What was sent: 256 pixels square, the middle of the photo, so teal on the left and orange
  // on the right. The photo itself (320 by 200) was not sent.
  expect(state.saved).toHaveLength(1);
  expect(state.saved[0]).not.toBe(LANDSCAPE_PHOTO);
  expect(await look(page, state.saved[0])).toEqual({
    side: [256, 256],
    left: 'teal',
    right: 'orange',
  });
  // Shown at once, in the card and in the header, without asking the server for it again.
  await expect(card(page).locator('.avatar-large img')).toBeVisible();
  await expect(accountAvatar(page).locator('img')).toBeVisible();
  expect(state.reads).toEqual([]);
  await expect(card(page).getByRole('button', { name: 'Change picture' })).toBeVisible();
  await expect(card(page).getByRole('button', { name: 'Remove picture' })).toBeVisible();
  // The person's own row on Team shows it too, still without a request for the picture.
  await goTo(page, 'Team');
  await expect(
    page.locator('.team-row').filter({ hasText: 'QA user' }).locator('.avatar img'),
  ).toBeVisible();
  expect(state.reads).toEqual([]);
});

test('the photo is moved with the arrow keys, a drag and the zoom', async ({ page }) => {
  const state = newState();
  await mock(page, state);
  await signIn(page);
  await openSettings(page, 'Profile');
  const dialog = cropper(page),
    frame = dialog.getByRole('img', { name: /Your photo in the round frame/ }),
    save = dialog.getByRole('button', { name: 'Save picture' });

  // Zoomed in twice, the frame shows a hundred pixels of the photo's width. Arrow right, in
  // large steps, until it is at the photo's right edge: all orange.
  await choose(page, photo);
  await dialog.getByLabel('Zoom').fill('2');
  await frame.focus();
  for (let i = 0; i < 8; i += 1) await page.keyboard.press('Shift+ArrowRight');
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(await look(page, state.saved[0])).toMatchObject({ left: 'orange', right: 'orange' });

  // Dragging the photo to the right brings its left side into the frame: all teal.
  await choose(page, photo);
  await dialog.getByLabel('Zoom').fill('2');
  const box = await frame.boundingBox(),
    y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.3, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, y, { steps: 4 });
  await page.mouse.move(box.x + box.width * 0.95, y, { steps: 4 });
  await page.mouse.up();
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(await look(page, state.saved[1])).toMatchObject({ left: 'teal', right: 'teal' });

  // Zoomed in on the middle and not moved: both colours are still there, and the picture is
  // still 256 pixels square.
  await choose(page, photo);
  await dialog.getByLabel('Zoom').fill('2');
  await expect(dialog.getByLabel('Zoom')).toHaveValue('2');
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(await look(page, state.saved[2])).toEqual({
    side: [256, 256],
    left: 'teal',
    right: 'orange',
  });
});

test('a file that cannot be used is explained, and a refused picture keeps the dialog open', async ({
  page,
}) => {
  const state = newState();
  await mock(page, state);
  await signIn(page);
  await openSettings(page, 'Profile');
  await choose(
    page,
    file('notes.txt', 'text/plain', Buffer.from('not a picture').toString('base64')),
  );
  await expect(card(page).getByRole('alert')).toContainText(
    'That file could not be opened as a picture.',
  );
  await expect(cropper(page)).toHaveCount(0);
  await choose(page, file('dot.png', 'image/png', TINY_PICTURE));
  await expect(card(page).getByRole('alert')).toContainText('That picture is too small.');
  await expect(cropper(page)).toHaveCount(0);

  // A usable photo clears the message. The server refuses it: said inside the dialog, which
  // stays open with the photo in place.
  state.refuse = [422, 'VALIDATION_FAILED'];
  await choose(page, photo);
  const dialog = cropper(page);
  await expect(card(page).getByRole('alert')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Save picture' }).click();
  await expect(dialog.getByRole('alert')).toContainText(
    'That picture could not be saved. Try another photo.',
  );
  await expect(dialog.getByRole('img', { name: /Your photo in the round frame/ })).toBeVisible();
  // Leaving with a photo chosen asks first.
  await dialog.getByRole('button', { name: 'Back' }).click();
  await page
    .getByRole('dialog', { name: 'Discard changes?' })
    .getByRole('button', { name: 'Discard changes' })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(card(page).locator('.avatar-large')).toHaveText('Q');
  await expect(accountAvatar(page).locator('img')).toHaveCount(0);
});

test('an account with a picture shows it after sign-in, and removing it brings the initial back', async ({
  page,
}) => {
  const state = newState({
    pictures: { [userId]: { version: 4, image: SAMPLE_PICTURE } },
  });
  state.account.pictureVersion = 4;
  state.members = [member(1, 'QA user', 'PRIMARY_ADMIN', 4)];
  await mock(page, state);
  await signIn(page);
  await expect(accountAvatar(page).locator('img')).toBeVisible();
  await openSettings(page, 'Profile');
  await expect(card(page).locator('.avatar-large img')).toBeVisible();
  // One request for one person's picture, however many places show it.
  expect(state.reads).toEqual([userId]);

  await card(page).getByRole('button', { name: 'Remove picture' }).click();
  const question = page.getByRole('dialog', { name: 'Remove your picture?' });
  await expect(question).toContainText('the first letter of your name');
  await question.getByRole('button', { name: 'Cancel' }).click();
  expect(state.removed).toBe(0);
  await card(page).getByRole('button', { name: 'Remove picture' }).click();
  await question.getByRole('button', { name: 'Remove picture' }).click();
  await expect(page.getByText('Profile picture removed.')).toBeVisible();
  expect(state.removed).toBe(1);
  await expect(card(page).locator('.avatar-large')).toHaveText('Q');
  await expect(card(page).locator('.avatar-large img')).toHaveCount(0);
  await expect(accountAvatar(page).locator('img')).toHaveCount(0);
  await expect(card(page).getByRole('button', { name: 'Choose a picture' })).toBeVisible();
  await expect(card(page).getByRole('button', { name: 'Remove picture' })).toHaveCount(0);
});

test('Team shows a picture where a member or someone asking to join has one', async ({ page }) => {
  const state = newState({
    members: [
      member(1, 'QA user', 'PRIMARY_ADMIN'),
      member(11, 'Meera Joshi', 'CAREGIVER', 2),
      member(12, 'Anita Shinde', 'FAMILY_MEMBER'),
      // Has a picture, but the server will not show it to this person: the initial stays.
      member(13, 'Hidden Person', 'FAMILY_MEMBER', 1),
    ],
    requests: [
      {
        id: id(41),
        groupId,
        version: 1,
        userId: id(21),
        status: 'PENDING_APPROVAL',
        name: 'Asha Patil',
        email: 'asha@example.test',
        pictureVersion: 1,
      },
    ],
    pictures: {
      [id(11)]: { version: 2, image: SAMPLE_PICTURE },
      [id(21)]: { version: 1, image: SAMPLE_PICTURE },
    },
  });
  await mock(page, state);
  await signIn(page);
  await goTo(page, 'Team');
  const row = (name) => page.locator('.team-row').filter({ hasText: name });
  await expect(row('Meera Joshi').locator('.avatar img')).toBeVisible();
  await expect(row('Asha Patil').locator('.avatar img')).toBeVisible();
  await expect(row('Anita Shinde').locator('.avatar')).toHaveText('A');
  await expect(row('Anita Shinde').locator('.avatar img')).toHaveCount(0);
  await expect(row('Hidden Person').locator('.avatar')).toHaveText('H');
  await expect(row('QA user').locator('.avatar')).toHaveText('Q');
  // Asked for only where the list says there is a picture.
  expect([...state.reads].sort()).toEqual([id(11), id(13), id(21)]);
  await noOverflow(page);

  // Coming back to the page does not ask again.
  await goTo(page, 'Overview');
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await goTo(page, 'Team');
  await expect(row('Meera Joshi').locator('.avatar img')).toBeVisible();
  expect(state.reads).toHaveLength(3);
});
