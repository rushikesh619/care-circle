import { expect, test } from '@playwright/test';
import { openSettings, replaceRecoveryCodes } from './shell-actions.mjs';

// Where recovery codes come from: setup hands them out, sign-in explains them, and an account
// with two-step sign-in but no codes is reminded. Every API call is mocked.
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
const group = {
  id: groupId,
  version: 1,
  membershipVersion: 1,
  name: 'Synthetic QA circle',
  timezone: 'Asia/Kolkata',
  recipient: { name: 'Fictional recipient' },
  emergencyContacts: [],
  role: 'FAMILY_MEMBER',
  updatedAt: timestamp,
};
const codes = Array.from({ length: 10 }, (_, i) => 'AAAA-BBBB-CC' + 'ABCDEFGHIJ'[i] + 'A');

/** Signs in through mocks; `extra` answers anything else first. Returns the non-GET calls. */
async function signIn(page, user, extra = () => null) {
  const calls = [];
  await page.route('**/api/v2/**', async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname.replace('/api/v2', ''),
      method = request.method();
    if (method !== 'GET' && path !== '/auth/refresh') calls.push(method + ' ' + path);
    const answer = await extra(route, path, method);
    if (answer !== null) return answer;
    if (path === '/auth/refresh') return error(route, 401, 'SESSION_REVOKED');
    if (path === '/auth/login')
      return route.fulfill({ json: { accessToken: token, expiresIn: 900, user } });
    if (path === '/groups') return route.fulfill({ json: { items: [group], nextCursor: null } });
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
          members: [],
        },
      });
    if (path === '/account/notification-preferences')
      return route.fulfill({
        json: { emailEnabled: false, emailScope: 'ALL', emailDeliverable: false },
      });
    if (path === '/privacy-requests')
      return route.fulfill({ json: { items: [], nextCursor: null } });
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
  await page.goto('/');
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  return calls;
}

test('sign-in explains where recovery codes come from, below the code field', async ({ page }) => {
  await page.route('**/api/v2/**', (route) =>
    new URL(route.request().url()).pathname === '/api/v2/auth/login'
      ? error(route, 401, 'MFA_REQUIRED')
      : error(route, 401, 'SESSION_REVOKED'),
  );
  await page.goto('/');
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  const toggle = page.getByRole('button', { name: 'Lost your phone? Use a recovery code' });
  await toggle.click();
  await expect(page.getByText(/one-time codes \(like ABCD-EFGH-JKLM\)/)).toBeVisible();
  await expect(page.getByText(/ovi-recovery-codes\.txt/)).toBeVisible();
  await expect(page.getByText(/No codes saved\?/)).toBeVisible();
  await expect(page.getByText(/Contact the team for help\.$/)).toBeVisible();
  // The toggle sits on its own line above the submit button, not beside it.
  const link = await page
    .getByRole('button', { name: 'Use my authenticator app instead' })
    .boundingBox();
  const submit = await page.getByRole('button', { name: 'Confirm and sign in' }).boundingBox();
  expect(link.y + link.height).toBeLessThanOrEqual(submit.y);
  await page.getByRole('button', { name: 'Use my authenticator app instead' }).click();
  await expect(page.getByText(/No codes saved\?/)).toHaveCount(0);
});

test('setting up the first authenticator hands out recovery codes', async ({ page }) => {
  const user = { id: userId, name: 'QA user', timezone: 'Asia/Kolkata', mfaEnabled: false };
  let enabled = false;
  const calls = await signIn(page, user, (route, path, method) => {
    if (path === '/auth/mfa/enroll')
      return route.fulfill({
        status: 201,
        json: {
          enrollmentId: '000000000000000000000007',
          secret: 'JBSWY3DPEHPK3PXPJBSWY3DP',
          otpauthUri: 'otpauth://totp/Ovi:qa?secret=JBSWY3DPEHPK3PXPJBSWY3DP&issuer=Ovi',
        },
      });
    if (path === '/auth/mfa/confirm') {
      enabled = true;
      return route.fulfill({ status: 204 });
    }
    if (path === '/auth/mfa/recovery-codes')
      return method === 'POST'
        ? route.fulfill({ json: { codes, createdAt: timestamp } })
        : route.fulfill({ json: { remaining: enabled ? 10 : 0, createdAt: timestamp } });
    return null;
  });
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await openSettings(page, 'Account security');
  const mfa = page.locator('article', {
    has: page.getByRole('heading', { name: 'Authenticator' }),
  });
  await expect(mfa.getByText(/you get 10 recovery codes/)).toBeVisible();
  await mfa.getByRole('button', { name: 'I already use an authenticator app' }).click();
  await mfa.getByLabel('6-digit authenticator code').fill('123456');
  await mfa.getByRole('button', { name: 'Confirm authenticator' }).click();
  await expect(mfa.getByRole('heading', { name: 'Save your recovery codes' })).toBeVisible();
  await expect(mfa.locator('.recovery-codes li')).toHaveCount(10);
  // Keeping the codes leads: Download is the main button, and the way on is set apart below.
  await expect(mfa.getByRole('button', { name: 'Download as text file' })).toHaveClass(/primary/);
  await expect(mfa.getByRole('button', { name: 'I have saved them' })).not.toHaveClass(/primary/);
  await mfa.getByRole('button', { name: 'I have saved them' }).click();
  await expect(mfa.getByText('10 unused codes left.')).toBeVisible();
  await expect(
    page.getByText('Generate recovery codes in Settings under Account security'),
  ).toHaveCount(0);
  expect(calls).toEqual([
    'POST /auth/login',
    'POST /auth/mfa/enroll',
    'POST /auth/mfa/confirm',
    'POST /auth/mfa/recovery-codes',
  ]);
});

const enrollment = {
  enrollmentId: '000000000000000000000007',
  secret: 'JBSWY3DPEHPK3PXPJBSWY3DP',
  otpauthUri: 'otpauth://totp/Ovi:qa?secret=JBSWY3DPEHPK3PXPJBSWY3DP&issuer=Ovi',
};

/** Signs in without an authenticator and starts setting one up; returns its Settings card. */
async function startAuthenticatorSetup(page) {
  const user = { id: userId, name: 'QA user', timezone: 'Asia/Kolkata', mfaEnabled: false };
  await signIn(page, user, (route, path) => {
    if (path === '/auth/mfa/enroll') return route.fulfill({ status: 201, json: enrollment });
    if (path === '/auth/mfa/recovery-codes')
      return route.fulfill({ json: { remaining: 0, createdAt: timestamp } });
    return null;
  });
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await openSettings(page, 'Account security');
  const mfa = page.locator('article', {
    has: page.getByRole('heading', { name: 'Authenticator' }),
  });
  await mfa.getByRole('button', { name: 'I already use an authenticator app' }).click();
  await expect(mfa.getByLabel('6-digit authenticator code')).toBeVisible();
  return mfa;
}

test('the setup key can be copied, and a phone opens its authenticator app', async ({
  page,
  isMobile,
}) => {
  await page.addInitScript(() => {
    globalThis.copied = [];
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text) => void globalThis.copied.push(text) },
    });
  });
  const mfa = await startAuthenticatorSetup(page);
  // A phone cannot scan its own screen, so it gets a link that opens the app; a computer
  // has no authenticator app to open and keeps the code to scan.
  const open = mfa.getByRole('link', { name: 'Open in authenticator app' });
  if (isMobile) {
    await expect(open).toHaveAttribute('href', enrollment.otpauthUri);
    await expect(mfa.getByText(/cannot scan a code shown on this screen/)).toBeVisible();
  } else await expect(open).toHaveCount(0);
  // Copying needs no unfolding of the "Can’t scan?" section.
  await mfa.getByRole('button', { name: 'Copy setup key' }).click();
  await expect(
    mfa.getByText('Setup key copied. Paste it into your authenticator app.'),
  ).toBeVisible();
  expect(await page.evaluate(() => globalThis.copied)).toEqual([enrollment.secret]);
});

test('a device that cannot copy says so and still shows the key to type', async ({
  page,
  isMobile,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error('denied')) },
    });
  });
  const mfa = await startAuthenticatorSetup(page);
  await mfa.getByRole('button', { name: 'Copy setup key' }).click();
  await expect(
    mfa.getByText('Copying is not available on this device. Type the key shown below instead.'),
  ).toBeVisible();
  // A phone has nothing to scan with, so its section is named for typing the key.
  await mfa
    .getByText(
      isMobile ? 'Show the setup key to type it' : 'Can’t scan? Enter the setup key manually',
    )
    .click();
  await expect(mfa.locator('.setup-key')).toHaveText(enrollment.secret);
});

test('signing in with two-step sign-in but no recovery codes shows a reminder', async ({
  page,
}) => {
  const user = { id: userId, name: 'QA user', timezone: 'Asia/Kolkata', mfaEnabled: true };
  await signIn(page, user, (route, path) =>
    path === '/auth/mfa/recovery-codes'
      ? route.fulfill({ json: { remaining: 0, createdAt: null } })
      : null,
  );
  await expect(
    page.getByText('You have no recovery codes. Generate them in Settings under Account security'),
  ).toBeVisible();
});

test('"Email me a copy" sends the shown codes only when asked, and explains a refusal', async ({
  page,
}) => {
  const user = { id: userId, name: 'QA user', timezone: 'Asia/Kolkata', mfaEnabled: true };
  const bodies = [];
  let refuse = true;
  const calls = await signIn(page, user, (route, path, method) => {
    if (path === '/auth/mfa/recovery-codes')
      return method === 'POST'
        ? route.fulfill({ json: { codes, createdAt: timestamp } })
        : route.fulfill({ json: { remaining: 10, createdAt: timestamp } });
    if (path === '/auth/mfa/recovery-codes/email') {
      bodies.push(route.request().postDataJSON());
      if (refuse) {
        refuse = false;
        return error(route, 503, 'EMAIL_UNAVAILABLE');
      }
      return route.fulfill({ status: 204 });
    }
    return null;
  });
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await openSettings(page, 'Account security');
  await replaceRecoveryCodes(page);
  await expect(page.locator('.recovery-codes li')).toHaveCount(10);
  // Nothing is emailed until the button is pressed.
  expect(calls.filter((c) => c.endsWith('/email'))).toEqual([]);
  const button = page.getByRole('button', { name: 'Email me a copy' });
  await button.click();
  await expect(page.getByText('Email is not available right now.')).toBeVisible();
  await button.click();
  await expect(page.getByRole('button', { name: 'Email sent' })).toBeDisabled();
  await expect(page.getByText('A copy is on its way to your email address.')).toBeVisible();
  expect(bodies).toEqual([{ codes }, { codes }]);
});
