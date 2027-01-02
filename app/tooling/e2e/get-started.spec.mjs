import { expect, test } from '@playwright/test';

// Getting started without a care circle (UI/UX step 12): the two ways in, joining with an
// invitation code, and waiting for an administrator's approval. Every API call is mocked.
function error(route, status, code) {
  return route.fulfill({
    status,
    json: { error: { code, message: code, details: {}, requestId: 'synthetic-qa' } },
  });
}
const userId = '000000000000000000000001',
  groupId = '000000000000000000000002',
  redemptionId = '000000000000000000000003',
  timestamp = '2026-12-09T12:00:00Z',
  // 43 characters from the alphabet an invitation code uses.
  code = 'Qa0-_'.repeat(8) + 'xyz';
const token =
  'test.' +
  Buffer.from(
    JSON.stringify({ sub: userId, sid: userId, exp: Math.floor(Date.now() / 1000) + 900 }),
  ).toString('base64url') +
  '.test';
const group = {
  id: groupId,
  version: 1,
  membershipVersion: 1,
  name: 'Synthetic QA circle',
  timezone: 'Asia/Kolkata',
  recipient: {
    name: 'Fictional recipient',
    gender: 'UNKNOWN',
    bloodGroup: 'UNKNOWN',
    allergies: null,
    chronicConditions: null,
  },
  emergencyContacts: [],
  role: 'FAMILY_MEMBER',
  updatedAt: timestamp,
};

/**
 * Mocks an account with no circle. `state.answer` is what the next invitation gets;
 * `state.member` says whether the account now belongs to the circle.
 */
async function mock(page, state) {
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
          user: { id: userId, name: 'QA user', timezone: 'Asia/Kolkata', mfaEnabled: false },
        },
      });
    if (path === '/invites/accept' && method === 'POST') {
      state.accepts.push(request.postDataJSON());
      if (state.answer === 'INVITE_INVALID') return error(route, 404, 'RESOURCE_NOT_FOUND');
      if (state.answer === 'APPROVED') state.member = true;
      return route.fulfill({
        status: 201,
        json: { id: redemptionId, groupId, version: 1, userId, status: state.answer },
      });
    }
    if (path === '/groups' && method === 'GET') {
      state.lists++;
      return route.fulfill({ json: { items: state.member ? [group] : [], nextCursor: null } });
    }
    if (path === '/groups/' + groupId + '/snapshot' && state.member)
      return route.fulfill({
        json: {
          snapshotId: '11111111-1111-4111-8111-111111111111',
          serverTime: timestamp,
          group,
          tasks: [],
          medications: [],
          doseLogs: [],
          truncated: false,
          members: [{ userId, name: 'QA user', role: 'FAMILY_MEMBER', version: 1 }],
        },
      });
    if (path === '/notifications/unread-count') return route.fulfill({ json: { count: 0 } });
    // The first-run screen lists the account's own export and deletion requests.
    if (path === '/privacy-requests' && method === 'GET')
      return route.fulfill({ json: { items: [], nextCursor: null } });
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
}
const fresh = (answer = 'PENDING_APPROVAL') => ({ answer, member: false, accepts: [], lists: 0 });

async function signIn(page) {
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
}

test('the first screen offers two ways in, each a button named by its title', async ({ page }) => {
  const state = fresh();
  await mock(page, state);
  await page.goto('/');
  await signIn(page);
  await expect(
    page.getByRole('heading', { name: 'How would you like to get started?' }),
  ).toBeVisible();
  const join = page.getByRole('button', { name: 'I have an invitation', exact: true }),
    create = page.getByRole('button', { name: 'Start a new care circle', exact: true });
  // The line under each title is its description, not part of its name.
  await expect(join).toHaveAccessibleDescription(/with the code they sent you\.$/);
  await expect(create).toHaveAccessibleDescription(/^For yourself or for someone you care for\./);

  // Each opens its own view with a way back.
  await create.click();
  await expect(page.getByRole('heading', { name: 'Create a care circle' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to options' }).click();
  await join.click();
  await expect(page.getByRole('heading', { name: 'Join a care circle' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to options' }).click();

  // "Check again" asks the server once more and stays here while there is no circle.
  const before = state.lists;
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect.poll(() => state.lists).toBeGreaterThan(before);
  await expect(join).toBeVisible();
  // Exporting or deleting the account stays reachable before a first circle exists.
  await expect(page.getByText('Privacy and your data')).toBeVisible();
});

test('the code field cleans a paste, counts down and stops a wrong code before it is sent', async ({
  page,
}) => {
  await page.addInitScript(
    (pasted) => {
      Object.defineProperty(globalThis.navigator, 'clipboard', {
        configurable: true,
        value: { readText: async () => pasted },
      });
      // A code copied from a message often arrives split over two lines.
    },
    '  ' + code.slice(0, 20) + '\n' + code.slice(20) + ' ',
  );
  const state = fresh();
  await mock(page, state);
  await page.goto('/');
  await signIn(page);
  await page.getByRole('button', { name: 'I have an invitation', exact: true }).click();
  const field = page.getByLabel('Invitation code'),
    submit = page.getByRole('button', { name: 'Join circle' });
  // The code is shown as typed, so it can be checked against the message it came in.
  await expect(field).toHaveAttribute('type', 'text');
  await expect(field).toHaveAccessibleDescription('A code has 43 characters.');
  await expect(submit).toBeDisabled();

  await field.fill('abc def');
  await expect(field).toHaveValue('abcdef');
  await expect(field).toHaveAccessibleDescription('6 of 43 characters, 37 to go.');
  await expect(submit).toBeDisabled();

  await field.fill('abc.def');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('alert')).toHaveText(
    /^A code has only letters, numbers, hyphens and underscores\./,
  );
  await expect(submit).toBeDisabled();

  await field.fill(code + 'AB');
  await expect(page.getByRole('alert')).toHaveText('That is 2 characters too long. A code has 43.');
  await expect(submit).toBeDisabled();

  await page.getByRole('button', { name: 'Paste code' }).click();
  await expect(field).toHaveValue(code);
  await expect(field).toHaveAccessibleDescription('The code is complete.');
  await expect(field).not.toHaveAttribute('aria-invalid', 'true');
  await expect(submit).toBeEnabled();
  expect(state.accepts).toHaveLength(0);
});

test('a browser that will not paste says how to paste by hand', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      configurable: true,
      value: { readText: () => Promise.reject(new Error('denied')) },
    });
  });
  await mock(page, fresh());
  await page.goto('/');
  await signIn(page);
  await page.getByRole('button', { name: 'I have an invitation', exact: true }).click();
  await page.getByRole('button', { name: 'Paste code' }).click();
  await expect(
    page.getByText('Pasting is not available here. Press and hold the field, then choose Paste.'),
  ).toBeVisible();
  await expect(page.getByLabel('Invitation code')).toHaveValue('');
});

test('a request that needs approval waits on its own screen, survives a reload and opens the circle by itself', async ({
  page,
}) => {
  const state = fresh('PENDING_APPROVAL');
  await mock(page, state);
  await page.goto('/');
  await signIn(page);
  await page.getByRole('button', { name: 'I have an invitation', exact: true }).click();
  await page.getByLabel('Invitation code').fill(code);
  await page.getByRole('button', { name: 'Join circle' }).click();

  const waiting = page.getByRole('heading', { name: 'Your request has been sent' });
  await expect(waiting).toBeVisible();
  await expect(page.getByText(/opens\s+your circle as soon as they do/)).toBeVisible();
  // Nothing to fill in while waiting, and the code is not kept anywhere.
  await expect(page.getByLabel('Invitation code')).toHaveCount(0);
  await expect(page.getByText('Privacy and your data')).toHaveCount(0);
  expect(state.accepts).toEqual([{ token: code }]);
  expect(await page.evaluate(() => globalThis.sessionStorage.getItem('ovi.join-waiting'))).toBe(
    userId,
  );
  expect(
    await page.evaluate(
      (secret) =>
        Object.values({ ...globalThis.sessionStorage, ...globalThis.localStorage }).some((v) =>
          String(v).includes(secret),
        ),
      code,
    ),
  ).toBe(false);

  // A reload ends the session in this mock; after signing in again the wait is still shown.
  await page.reload();
  await signIn(page);
  await expect(waiting).toBeVisible();

  // "Check now" looks again; with no answer yet the screen stays.
  const before = state.lists;
  await page.getByRole('button', { name: 'Check now' }).click();
  await expect.poll(() => state.lists).toBeGreaterThan(before);
  await expect(waiting).toBeVisible();

  // The administrator approves. Returning to the window is one of the moments the app looks
  // again by itself: the circle opens with nothing pressed.
  state.member = true;
  await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  expect(await page.evaluate(() => globalThis.sessionStorage.getItem('ovi.join-waiting'))).toBe(
    null,
  );
});

test('another invitation can be tried while waiting, and one made for the person joins at once', async ({
  page,
}) => {
  const state = fresh('PENDING_APPROVAL');
  await mock(page, state);
  await page.goto('/');
  await signIn(page);
  await page.getByRole('button', { name: 'I have an invitation', exact: true }).click();
  await page.getByLabel('Invitation code').fill(code);
  await page.getByRole('button', { name: 'Join circle' }).click();
  await expect(page.getByRole('heading', { name: 'Your request has been sent' })).toBeVisible();

  await page.getByRole('button', { name: 'Use a different invitation' }).click();
  await expect(page.getByRole('heading', { name: 'Join a care circle' })).toBeVisible();
  expect(await page.evaluate(() => globalThis.sessionStorage.getItem('ovi.join-waiting'))).toBe(
    null,
  );
  // An invitation made for this person's email address needs no approval.
  state.answer = 'APPROVED';
  await page.getByLabel('Invitation code').fill(code);
  await page.getByRole('button', { name: 'Join circle' }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  expect(state.accepts).toHaveLength(2);
});

test('a refused code keeps the form and what was typed', async ({ page }) => {
  const state = fresh('INVITE_INVALID');
  await mock(page, state);
  await page.goto('/');
  await signIn(page);
  await page.getByRole('button', { name: 'I have an invitation', exact: true }).click();
  await page.getByLabel('Invitation code').fill(code);
  await page.getByRole('button', { name: 'Join circle' }).click();
  await expect.poll(() => state.accepts.length).toBe(1);
  await expect(page.getByRole('heading', { name: 'Join a care circle' })).toBeVisible();
  await expect(page.getByLabel('Invitation code')).toHaveValue(code);
  await expect(page.getByRole('heading', { name: 'Your request has been sent' })).toHaveCount(0);
});
