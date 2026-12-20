import { expect, test } from '@playwright/test';

// Real flow (APP_ENV=stage or production): the server reports dataMode "real" on /health/live
// and the app drops every synthetic-data label, asks for agreement to the care-coordination
// notice and sends its terms. Every API call is mocked.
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

test('the real flow shows no synthetic wording and records the care-coordination consent', async ({
  page,
}) => {
  let group = null;
  const posts = [];
  await page.route('**/health/live', (route) =>
    route.fulfill({ json: { status: 'ok', stage: 'synthetic-atlas', dataMode: 'real' } }),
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
          user: { id: userId, name: 'Priya', timezone: 'Asia/Kolkata', mfaEnabled: true },
        },
      });
    if (path === '/auth/mfa/recovery-codes' && method === 'GET')
      return route.fulfill({ json: { remaining: 10, createdAt: timestamp } });
    if (path === '/groups' && method === 'POST') {
      const body = request.postDataJSON();
      posts.push(body);
      group = {
        id: groupId,
        version: 1,
        membershipVersion: 1,
        name: body.name,
        timezone: body.timezone,
        recipient: {
          gender: 'UNKNOWN',
          bloodGroup: 'UNKNOWN',
          allergies: null,
          chronicConditions: null,
          ...body.recipient,
        },
        emergencyContacts: [],
        role: 'PRIMARY_ADMIN',
        updatedAt: timestamp,
      };
      return route.fulfill({ status: 201, json: group });
    }
    if (path === '/groups')
      return route.fulfill({ json: { items: group ? [group] : [], nextCursor: null } });
    if (path === '/groups/' + groupId + '/snapshot' && group)
      return route.fulfill({
        json: {
          snapshotId: '11111111-1111-4111-8111-111111111111',
          serverTime: timestamp,
          group,
          consent: {
            authorityType: posts[0].consent.authorityType,
            noticeVersion: posts[0].consent.noticeVersion,
            recordedAt: timestamp,
            recordedBy: userId,
          },
          tasks: [],
          medications: [],
          doseLogs: [],
          truncated: false,
          members: [{ userId, name: 'Priya', role: 'PRIMARY_ADMIN', version: 1 }],
        },
      });
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
  await page.goto('/');
  await expect(page).toHaveTitle('Ovi');
  await expect(page.getByText('It is not an emergency or medical service.').first()).toBeVisible();
  await expect(page.getByText(/synthetic|fictional/i)).toHaveCount(0);

  await page.getByLabel('Email address').fill('priya@gmail.com');
  await page.getByLabel('Password').fill('a-long-unique-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Create a care circle', exact: true }).click();

  await page.getByLabel('Circle name').fill('Sharma family');
  await page.getByLabel('Name of the person receiving care').fill('Asha Sharma');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByLabel('Date of birth', { exact: true })).toBeVisible();
  await expect(page.getByText(/synthetic|fictional/i)).toHaveCount(0);
  await page.getByRole('button', { name: 'Skip for now' }).click();

  await expect(page.getByText(/^Notice v1-draft\./)).toBeVisible();
  await expect(page.getByText(/synthetic|fictional/i)).toHaveCount(0);
  const create = page.getByRole('button', { name: 'Create care circle', exact: true });
  await page.getByLabel('I am acting for them with their agreement').check();
  await expect(create).toBeDisabled();
  await page.getByLabel('I have read this notice and agree to it.').check();
  await create.click();

  await expect(page.getByRole('heading', { name: 'Care overview' })).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0]).toEqual({
    name: 'Sharma family',
    timezone: 'Asia/Kolkata',
    recipient: { name: 'Asha Sharma' },
    consent: {
      authorityType: 'AUTHORIZED_REPRESENTATIVE',
      noticeVersion: 'v1-draft',
      scope: 'CARE_COORDINATION',
    },
  });
  await expect(
    page.getByText(
      'Consent recorded 9 Dec 2026 by Priya, acting for the recipient with their agreement · notice v1-draft',
    ),
  ).toBeVisible();
  await expect(page.getByText('In an emergency call 112.').first()).toBeVisible();
  await expect(page.getByText(/synthetic|fictional|staging/i)).toHaveCount(0);

  // The profile form takes a real phone number format and has no fictional labels.
  await page.getByText('Edit recipient and emergency contacts').click();
  await expect(page.getByLabel('TPA helpline')).toHaveAttribute('pattern', '\\+[1-9][0-9]{7,14}');
  await expect(page.getByLabel('Preferred hospital')).toBeVisible();
});

test('a server that reports the synthetic flow keeps the synthetic wording', async ({ page }) => {
  await page.route('**/health/live', (route) =>
    route.fulfill({ json: { status: 'ok', stage: 'synthetic-atlas', dataMode: 'synthetic' } }),
  );
  await page.route('**/api/v2/**', (route) =>
    new URL(route.request().url()).pathname.endsWith('/auth/refresh')
      ? error(route, 401, 'SESSION_REVOKED')
      : error(route, 503, 'DEPENDENCY_UNAVAILABLE'),
  );
  await page.goto('/');
  await expect(page).toHaveTitle('Ovi — Staging');
  await expect(page.getByText('Synthetic staging • No real patient data')).toBeVisible();
});
