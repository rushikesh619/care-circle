import { expect, test } from '@playwright/test';

// Logging on the screen (UI/UX step 9): the reference shown with a server failure, the reports
// sent for problems nothing handled, and the screen shown when drawing the app fails. Every API
// call is mocked; reports sent to POST /client-logs are collected in `state.reports`.

const user = '0000000000000000000000a1',
  group = '0000000000000000000000a2',
  timestamp = '2026-12-09T12:00:00Z';
const FAILED_REQUEST = '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  REPORT_REQUEST = '0a1b2c3d-8b86-4d11-b42d-00c04fc964ff';
const token =
  'test.' +
  Buffer.from(
    JSON.stringify({ sub: user, sid: user, exp: Math.floor(Date.now() / 1000) + 900 }),
  ).toString('base64url') +
  '.test';
const session = {
  accessToken: token,
  expiresIn: 900,
  user: { id: user, name: 'QA user', timezone: 'Asia/Kolkata', mfaEnabled: false },
};
const circle = {
  id: group,
  version: 1,
  membershipVersion: 1,
  name: 'Synthetic QA circle',
  timezone: 'Asia/Kolkata',
  recipient: {
    name: 'Fictional recipient',
    dob: '1950-03-04',
    gender: 'FEMALE',
    bloodGroup: 'B+',
    allergies: [],
    chronicConditions: [],
  },
  emergencyContacts: [],
  role: 'FAMILY_MEMBER',
  updatedAt: timestamp,
};
const error = (route, status, code, requestId = 'synthetic-qa') =>
  route.fulfill({ status, json: { error: { code, message: code, details: {}, requestId } } });

async function workspace(page) {
  const state = { signedIn: false, failSnapshot: false, reports: [] };
  await page.route('**/health/live', (route) =>
    route.fulfill({ json: { status: 'ok', dataMode: 'synthetic' } }),
  );
  await page.route('**/api/v2/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v2/client-logs') {
      state.reports.push({
        body: route.request().postDataJSON(),
        authorization: route.request().headers().authorization ?? '',
      });
      return route.fulfill({ status: 204, body: '', headers: { 'X-Request-Id': REPORT_REQUEST } });
    }
    if (path === '/api/v2/auth/refresh')
      return state.signedIn
        ? route.fulfill({ json: session })
        : error(route, 401, 'SESSION_REVOKED');
    if (path === '/api/v2/auth/login') {
      state.signedIn = true;
      return route.fulfill({ json: session });
    }
    if (path === '/api/v2/groups')
      return route.fulfill({ json: { items: [circle], nextCursor: null } });
    if (path === '/api/v2/groups/' + group + '/snapshot')
      return state.failSnapshot
        ? error(route, 503, 'DEPENDENCY_UNAVAILABLE', FAILED_REQUEST)
        : route.fulfill({
            json: {
              snapshotId: '11111111-1111-4111-8111-111111111111',
              serverTime: timestamp,
              group: circle,
              tasks: [],
              medications: [],
              doseLogs: [],
              truncated: false,
              members: [{ userId: user, name: 'QA user', role: circle.role, version: 1 }],
            },
          });
    if (path === '/api/v2/groups/' + group + '/sync-status')
      return route.fulfill({ json: { membershipVersion: 1, revision: null } });
    if (path === '/api/v2/notifications/unread-count')
      return route.fulfill({ json: { count: 0, capped: false } });
    if (path === '/api/v2/groups/' + group + '/tasks')
      return route.fulfill({ json: { items: [], nextCursor: null } });
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
  await page.goto('/');
  return state;
}
async function signIn(page) {
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
}
/** Throws in the page the way a bug would: outside any handler of the app. */
const throwInPage = (page, name, message) =>
  page.evaluate(
    ([errorName, text]) => {
      globalThis.setTimeout(() => {
        throw new globalThis[errorName](text);
      }, 0);
    },
    [name, message],
  );
const bodies = (state) => state.reports.map((report) => report.body);

test('an error message after a server failure carries that request’s reference', async ({
  page,
}) => {
  const state = await workspace(page);
  await signIn(page);
  state.failSnapshot = true;
  await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('focus')));
  const toast = page.getByRole('alert').filter({ hasText: 'Snapshot unavailable.' });
  await expect(toast).toBeVisible({ timeout: 15000 });
  // The first eight characters of the failed request's id, as its log line starts.
  await expect(toast.getByText('Reference 6F9619FF', { exact: true })).toBeVisible();
  // The server has its own line for a failed request: the screen sends no report for it.
  expect(state.reports).toEqual([]);
});

test('a refusal the mock gives no real request id shows no reference', async ({ page }) => {
  await workspace(page);
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.route('**/api/v2/auth/login', (route) => error(route, 503, 'DEPENDENCY_UNAVAILABLE'));
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await expect(page.getByText(/^Reference /)).toHaveCount(0);
});

test('an error nothing caught is reported once, with its class and view but not its message', async ({
  page,
}) => {
  const state = await workspace(page);
  await expect(page.getByLabel('Email address')).toBeVisible();
  await throwInPage(page, 'TypeError', 'Cannot read "Blood test report" of asha@example.test');
  await expect.poll(() => state.reports.length).toBe(1);
  expect(state.reports[0]).toEqual({
    body: { level: 'error', kind: 'error', errorName: 'TypeError', view: 'sign_in' },
    // A report carries no session: it can be sent before anyone has signed in.
    authorization: '',
  });
  await signIn(page);
  // The same problem again within the minute is not sent twice.
  await throwInPage(page, 'TypeError', 'Cannot read "Blood test report" of asha@example.test');
  await throwInPage(page, 'RangeError', 'Invalid time value');
  await expect.poll(() => state.reports.length).toBe(2);
  expect(bodies(state)[1]).toEqual({
    level: 'error',
    kind: 'error',
    errorName: 'RangeError',
    view: 'overview',
  });
  const sent = JSON.stringify(state.reports);
  for (const typed of ['Blood test', 'example.test', 'Invalid time'])
    expect(sent).not.toContain(typed);
});

test('a promise nobody handled is reported; a lost connection and a refusal are not', async ({
  page,
}) => {
  const state = await workspace(page);
  await signIn(page);
  await page.evaluate(() => {
    const named = (name, extra = {}) => Object.assign(new Error('x'), { name, ...extra });
    void Promise.reject(named('ConnectionError'));
    void Promise.reject(named('AbortError'));
    void Promise.reject(named('ApiError', { status: 409 }));
    void Promise.reject(named('SyntaxError'));
  });
  await expect.poll(() => state.reports.length).toBe(1);
  expect(bodies(state)[0]).toEqual({
    level: 'error',
    kind: 'unhandledrejection',
    errorName: 'SyntaxError',
    view: 'overview',
  });
});

test('when drawing the app fails, a plain screen offers Reload and the problem is reported', async ({
  page,
}) => {
  const state = await workspace(page);
  await signIn(page);
  // Fault injection: the next time the app draws a date, the browser refuses.
  await page.evaluate(() => {
    Date.prototype.toLocaleString = () => {
      throw new RangeError('Invalid time value');
    };
  });
  // Anything that makes the app draw again will do; here, the window gaining focus.
  await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('focus')));
  const crash = page.getByRole('alert').filter({ hasText: 'Something went wrong' });
  await expect(crash.getByRole('heading', { name: 'Something went wrong' })).toBeVisible();
  await expect(crash).toContainText('Nothing you saved is lost.');
  await expect
    .poll(() => bodies(state).some((b) => b.kind === 'render' && b.errorName === 'RangeError'))
    .toBe(true);
  // The reference of the report itself, so the person can quote it.
  await expect(crash).toContainText('quote reference 0A1B2C3D');
  await crash.getByRole('button', { name: 'Reload Ovi' }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
});
