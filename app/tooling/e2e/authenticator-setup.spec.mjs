import { expect, test } from '@playwright/test';

// Setting up two-step sign-in before a first care circle (UI/UX step 13): the opening screen
// with its two paths, the four guided steps, a refused code, a setup that timed out, and the
// recovery codes. Every API call is mocked.
function error(route, status, code) {
  return route.fulfill({
    status,
    json: { error: { code, message: code, details: {}, requestId: 'synthetic-qa' } },
  });
}
const userId = '000000000000000000000001',
  timestamp = '2026-12-09T12:00:00Z';
const token =
  'test.' +
  Buffer.from(
    JSON.stringify({ sub: userId, sid: userId, exp: Math.floor(Date.now() / 1000) + 900 }),
  ).toString('base64url') +
  '.test';
const codes = Array.from({ length: 10 }, (_, i) => 'AAAA-BBBB-CC' + 'ABCDEFGHIJ'[i] + 'A');
// 32 characters, as the server issues them; the QR code is drawn only for a key of that length.
const secrets = ['JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', 'KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU'];
const enrollment = (n) => ({
  enrollmentId: '00000000000000000000000' + (7 + n),
  secret: secrets[n],
  otpauthUri: 'otpauth://totp/Ovi:qa%40example.test?secret=' + secrets[n] + '&issuer=Ovi',
});

/**
 * Mocks an account with no circle and no authenticator. `state.confirm` lists the answers to
 * successive confirmations: an error code, or 'ok'.
 */
async function mock(page, state) {
  await page.route('**/api/v2/**', async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname.replace('/api/v2', ''),
      method = request.method();
    if (method !== 'GET' && path !== '/auth/refresh' && path !== '/auth/login')
      state.calls.push(method + ' ' + path);
    if (path === '/auth/refresh') return error(route, 401, 'SESSION_REVOKED');
    if (path === '/auth/login')
      return route.fulfill({
        json: {
          accessToken: token,
          expiresIn: 900,
          user: { id: userId, name: 'QA user', timezone: 'Asia/Kolkata', mfaEnabled: false },
        },
      });
    if (path === '/groups' && method === 'GET')
      return route.fulfill({ json: { items: [], nextCursor: null } });
    if (path === '/privacy-requests' && method === 'GET')
      return route.fulfill({ json: { items: [], nextCursor: null } });
    if (path === '/auth/mfa/enroll')
      return route.fulfill({ status: 201, json: enrollment(state.enrolled++) });
    if (path === '/auth/mfa/confirm') {
      state.confirmed.push(request.postDataJSON());
      const answer = state.confirm.shift() ?? 'ok';
      if (answer === 'ok') return route.fulfill({ status: 204 });
      return error(
        route,
        answer === 'MFA_REQUIRED' ? 401 : answer === 'RATE_LIMITED' ? 429 : 422,
        answer,
      );
    }
    if (path === '/auth/mfa/recovery-codes' && method === 'POST')
      return route.fulfill({ json: { codes, createdAt: timestamp } });
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
}
const fresh = (...confirm) => ({ calls: [], confirmed: [], confirm, enrolled: 0 });

/** Signs in and opens "Start a new care circle", which asks for the second sign-in step first. */
async function openSetup(page) {
  await page.goto('/');
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Start a new care circle', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Add a second step to your sign-in' }),
  ).toBeVisible();
}
/** The word is never shown: people are told about a second sign-in step and an app. */
const noJargon = (page) => expect(page.getByText(/\bMFA\b|\b2FA\b|\bTOTP\b/)).toHaveCount(0);
const step = (page) =>
  page.getByRole('list', { name: 'Authenticator setup' }).locator('[aria-current="step"]');

test('the guided path walks a newcomer from getting an app to the recovery codes', async ({
  page,
  isMobile,
}) => {
  const state = fresh('MFA_REQUIRED');
  await mock(page, state);
  await openSetup(page);

  // The opening screen says what this is and why, and asks for nothing from the server yet.
  await expect(page.getByText(/a new 6-digit code every 30 seconds/)).toBeVisible();
  await expect(page.getByText(/a stolen password alone cannot open/)).toBeVisible();
  const quick = page.getByRole('button', { name: 'I already use an authenticator app' });
  await expect(quick).toHaveAccessibleDescription(/One screen\.$/);
  await noJargon(page);
  expect(state.calls).toEqual([]);

  // Step 1: get an app. Still no setup key, so nothing is ageing while the app installs.
  await page.getByRole('button', { name: 'I’m new to this, show me how' }).click();
  await expect(page.getByRole('heading', { name: 'Get an authenticator app' })).toBeFocused();
  await expect(step(page)).toHaveText(/Step 1 of 4: Get an app/);
  const stores = page.locator('.store-links').getByRole('link');
  if (isMobile) {
    // The test phone is an Android one: its own store only.
    await expect(stores).toHaveText([
      'Google Authenticator on Google Play',
      'Microsoft Authenticator on Google Play',
    ]);
  } else {
    await expect(stores).toHaveCount(4);
    await expect(
      page.getByText(/Install the app on your phone, not on this computer/),
    ).toBeVisible();
  }
  await expect(stores.first()).toHaveAttribute(
    'href',
    'https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2',
  );
  for (const link of await stores.all()) {
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  }
  expect(state.calls).toEqual([]);

  // Step 2: add the account. Reaching it asks for the setup key, once.
  await page.getByRole('button', { name: 'I’ve installed it' }).click();
  await expect(page.getByRole('heading', { name: 'Add Ovi to the app' })).toBeFocused();
  await expect(step(page)).toHaveText(/Step 2 of 4: Add Ovi/);
  expect(state.calls).toEqual(['POST /auth/mfa/enroll']);
  if (isMobile) {
    await expect(page.getByRole('link', { name: 'Open in authenticator app' })).toHaveAttribute(
      'href',
      enrollment(0).otpauthUri,
    );
    await expect(page.getByText('Nothing opened? Add it by hand:')).toBeVisible();
    await expect(page.locator('.setup-steps li')).toHaveCount(4);
  } else {
    await expect(page.locator('.setup-steps li')).toHaveText([
      'Open the authenticator app on your phone.',
      'Tap + and choose to scan a QR code.',
      /^Point the phone’s camera at the code below\./,
    ]);
    await expect(
      page.getByRole('img', { name: 'Scan this code with your authenticator app' }),
    ).toBeVisible();
  }
  // The code is not asked for on this screen.
  await expect(page.getByLabel('6-digit authenticator code')).toHaveCount(0);

  // Going back a step and forward again keeps the key that may already be in the app.
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Get an authenticator app' })).toBeFocused();
  await page.getByRole('button', { name: 'I’ve installed it' }).click();
  await expect(page.getByRole('heading', { name: 'Add Ovi to the app' })).toBeFocused();
  expect(state.calls).toEqual(['POST /auth/mfa/enroll']);

  // Step 3: a refused code is explained under the boxes, which empty for the next one.
  await page.getByRole('button', { name: 'Next: type the code' }).click();
  await expect(page.getByRole('heading', { name: 'Type the code from the app' })).toBeFocused();
  await expect(step(page)).toHaveText(/Step 3 of 4: Type the code/);
  const field = page.getByLabel('6-digit authenticator code');
  await field.fill('123 456');
  await expect(field).toHaveValue('123456');
  await page.getByRole('button', { name: 'Confirm authenticator' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'That code was not accepted.' }),
  ).toHaveText(/check that your phone sets its date and time automatically\.$/);
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveValue('');
  await noJargon(page);
  // Typing again clears the complaint.
  await field.fill('654321');
  await expect(field).not.toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('button', { name: 'Confirm authenticator' }).click();

  // Step 4: the recovery codes, with the reason first.
  await expect(page.getByRole('heading', { name: 'Save your recovery codes' })).toBeFocused();
  await expect(step(page)).toHaveText(/Step 4 of 4: Save codes/);
  await expect(
    page.getByText(/If you lose or change your phone, one of these codes gets you back in\./),
  ).toBeVisible();
  await expect(page.locator('.recovery-codes li')).toHaveCount(10);
  await expect(page.getByRole('button', { name: 'Download as text file' })).toHaveClass(/primary/);
  await page.getByRole('button', { name: 'I have saved them' }).click();

  // The circle form follows.
  await expect(page.getByText('Step 1 of 3 · Circle and recipient')).toBeVisible();
  expect(state.confirmed).toEqual([
    { enrollmentId: enrollment(0).enrollmentId, code: '123456' },
    { enrollmentId: enrollment(0).enrollmentId, code: '654321' },
  ]);
  expect(state.calls).toEqual([
    'POST /auth/mfa/enroll',
    'POST /auth/mfa/confirm',
    'POST /auth/mfa/confirm',
    'POST /auth/mfa/recovery-codes',
  ]);
});

test('the quick path is one screen, and either path can be left for the other', async ({
  page,
  isMobile,
}) => {
  const state = fresh();
  await mock(page, state);
  await openSetup(page);
  await page.getByRole('button', { name: 'I already use an authenticator app' }).click();
  await expect(
    page.getByRole('heading', { name: 'Add Ovi to your authenticator app' }),
  ).toBeFocused();
  // No stepper on the one-screen path: the key and the code are together.
  await expect(page.getByRole('list', { name: 'Authenticator setup' })).toHaveCount(0);
  await expect(page.getByLabel('6-digit authenticator code')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy setup key' })).toBeVisible();
  if (isMobile) {
    // A phone opens its app; the QR code is kept for an app on another device.
    await expect(page.getByRole('link', { name: 'Open in authenticator app' })).toBeVisible();
    const scan = page.getByRole('img', { name: 'Scan this code with your authenticator app' });
    await expect(scan).toBeHidden();
    await page.getByText('Authenticator on another device? Show the QR code').click();
    await expect(scan).toBeVisible();
  }
  expect(state.calls).toEqual(['POST /auth/mfa/enroll']);

  // "Show me how" starts the guide at its first step and keeps the key just issued.
  await page.getByRole('button', { name: 'New to this? Show me how' }).click();
  await expect(page.getByRole('heading', { name: 'Get an authenticator app' })).toBeFocused();
  await page.getByRole('button', { name: 'I’ve installed it' }).click();
  await expect(page.getByRole('heading', { name: 'Add Ovi to the app' })).toBeFocused();
  expect(state.calls).toEqual(['POST /auth/mfa/enroll']);

  // And the guide can be left for the one screen at its first step.
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: 'I already use an authenticator app' }).click();
  await expect(
    page.getByRole('heading', { name: 'Add Ovi to your authenticator app' }),
  ).toBeFocused();
  expect(state.calls).toEqual(['POST /auth/mfa/enroll']);

  // "Cancel setup" returns to the opening screen; choosing again asks for a new key.
  await page.getByRole('button', { name: 'Cancel setup' }).click();
  await expect(
    page.getByRole('heading', { name: 'Add a second step to your sign-in' }),
  ).toBeFocused();
  await page.getByRole('button', { name: 'I already use an authenticator app' }).click();
  await expect(page.getByLabel('6-digit authenticator code')).toBeVisible();
  expect(state.calls).toEqual(['POST /auth/mfa/enroll', 'POST /auth/mfa/enroll']);
  await page.getByLabel('6-digit authenticator code').fill('123456');
  await page.getByRole('button', { name: 'Confirm authenticator' }).click();
  await expect(page.getByRole('heading', { name: 'Save your recovery codes' })).toBeFocused();
  // The second key is the one confirmed.
  expect(state.confirmed).toEqual([{ enrollmentId: enrollment(1).enrollmentId, code: '123456' }]);
});

test('a setup that timed out says so and starts again with a new key', async ({ page }) => {
  // The server keeps a setup key for ten minutes and then answers that it does not know it.
  const state = fresh('INVALID_REQUEST', 'RATE_LIMITED');
  await mock(page, state);
  await openSetup(page);
  await page.getByRole('button', { name: 'I’m new to this, show me how' }).click();
  await page.getByRole('button', { name: 'I’ve installed it' }).click();
  await page.getByRole('button', { name: 'Next: type the code' }).click();
  await page.getByLabel('6-digit authenticator code').fill('123456');
  const confirm = page.getByRole('button', { name: 'Confirm authenticator' });
  await confirm.click();
  const timedOut = page.getByRole('alert').filter({ hasText: 'This setup has timed out' });
  await expect(timedOut).toContainText('a setup key works for 10 minutes');
  await expect(timedOut).toContainText('The earlier one no longer works');
  // The dead key's code cannot be sent again.
  await expect(confirm).toBeDisabled();

  // Starting again issues a new key and returns to the step that shows it.
  await timedOut.getByRole('button', { name: 'Start again with a new key' }).click();
  await expect(page.getByRole('heading', { name: 'Add Ovi to the app' })).toBeFocused();
  expect(state.calls).toEqual([
    'POST /auth/mfa/enroll',
    'POST /auth/mfa/confirm',
    'POST /auth/mfa/enroll',
  ]);

  // Too many tries is said above the form, in plain words.
  await page.getByRole('button', { name: 'Next: type the code' }).click();
  await page.getByLabel('6-digit authenticator code').fill('123456');
  await confirm.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Too many attempts.' })).toHaveText(
    'Too many attempts. Wait a few minutes, then try again.',
  );
  await noJargon(page);
  expect(state.confirmed.at(-1)).toEqual({
    enrollmentId: enrollment(1).enrollmentId,
    code: '123456',
  });
});

test('copying the recovery codes says that it worked', async ({ page }) => {
  await page.addInitScript(() => {
    globalThis.copied = [];
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text) => void globalThis.copied.push(text) },
    });
  });
  const state = fresh();
  await mock(page, state);
  await openSetup(page);
  await page.getByRole('button', { name: 'I already use an authenticator app' }).click();
  await page.getByLabel('6-digit authenticator code').fill('123456');
  await page.getByRole('button', { name: 'Confirm authenticator' }).click();
  await expect(page.getByRole('heading', { name: 'Save your recovery codes' })).toBeVisible();
  await page.getByRole('button', { name: 'Copy codes' }).click();
  await expect(
    page.getByText('Codes copied. Paste them somewhere only you can open.'),
  ).toBeVisible();
  expect(await page.evaluate(() => globalThis.copied)).toEqual([codes.join('\n')]);
});
