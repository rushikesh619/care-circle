import { expect, test } from '@playwright/test';

// Creating a care circle in three steps (Phase 5b): circle and recipient, optional health
// details, consent. Nothing is sent before the last step, skipped details are left out of the
// request, and the recorded consent is shown on the overview. Every API call is mocked.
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

test('a circle is created in three steps with optional details and a consent choice', async ({
  page,
}) => {
  let group = null;
  const posts = [];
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
    if (path === '/auth/mfa/recovery-codes' && method === 'GET')
      return route.fulfill({ json: { remaining: 10, createdAt: timestamp } });
    if (path === '/groups' && method === 'POST') {
      const body = request.postDataJSON();
      posts.push({ body, key: request.headers()['idempotency-key'] });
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
            authorityType: posts[0].body.consent.authorityType,
            noticeVersion: posts[0].body.consent.noticeVersion,
            recordedAt: timestamp,
            recordedBy: userId,
          },
          tasks: [],
          medications: [],
          doseLogs: [],
          truncated: false,
          members: [{ userId, name: 'QA user', role: 'PRIMARY_ADMIN', version: 1 }],
        },
      });
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
  await page.goto('/');
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Start a new care circle', exact: true }).click();

  // Step 1: circle and recipient.
  await expect(page.getByText('Step 1 of 3 · Circle and recipient')).toBeVisible();
  await page.getByLabel('Fictional circle name').fill('Synthetic QA circle');
  await page.getByLabel('Fictional recipient name').fill('Fictional recipient');
  await page.getByRole('button', { name: 'Next', exact: true }).click();

  // Step 2: everything starts unknown; Back keeps what was typed.
  await expect(page.getByText('Step 2 of 3 · Health details (optional)')).toBeVisible();
  await expect(page.getByLabel('Gender')).toHaveValue('UNKNOWN');
  await expect(page.getByLabel('Blood group')).toHaveValue('UNKNOWN');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByLabel('Fictional circle name')).toHaveValue('Synthetic QA circle');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByLabel('Date of birth (fictional)').fill('1950-03-12');
  await page
    .getByRole('group', { name: 'Allergies' })
    .getByLabel('Record status')
    .selectOption('none');
  await page.getByRole('button', { name: 'Next', exact: true }).click();

  // Step 3: creating needs both the consent choice and the synthetic-data confirmation.
  await expect(page.getByText('Step 3 of 3 · Consent')).toBeVisible();
  const create = page.getByRole('button', { name: 'Create care circle', exact: true });
  await expect(create).toBeDisabled();
  await page.getByLabel('I am acting for them with their agreement').check();
  await expect(create).toBeDisabled();
  await page.getByLabel('I confirm this is synthetic test data').check();
  expect(posts).toHaveLength(0);
  await create.click();

  await expect(page.getByRole('heading', { name: 'Care overview' })).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0].key).toMatch(/^[0-9a-f-]{36}$/);
  // Details left unknown (gender, blood group, conditions) are not in the request at all.
  expect(posts[0].body).toEqual({
    name: 'Synthetic QA circle',
    timezone: 'Asia/Kolkata',
    recipient: { name: 'Fictional recipient', dob: '1950-03-12', allergies: [] },
    consent: {
      authorityType: 'AUTHORIZED_REPRESENTATIVE',
      noticeVersion: 'synthetic-v1',
      scope: 'SYNTHETIC_TEST_ONLY',
    },
  });
  await expect(
    page.getByText(
      'Consent recorded 9 Dec 2026 by QA user, acting for the recipient with their agreement · notice synthetic-v1',
    ),
  ).toBeVisible();
  const values = page.locator('.sos .details > div strong');
  await expect(values.nth(0)).toHaveText(/^12 Mar 1950 · \d+ years$/);
  await expect(values.nth(3)).toHaveText('None known');
  await expect(page.locator('.sos .details > .unknown')).toHaveCount(6);
});

test('skipping the health step sends the recipient name only', async ({ page }) => {
  const posts = [];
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
    if (path === '/auth/mfa/recovery-codes' && method === 'GET')
      return route.fulfill({ json: { remaining: 10, createdAt: timestamp } });
    if (path === '/groups' && method === 'POST') {
      posts.push(request.postDataJSON());
      return error(route, 422, 'VALIDATION_FAILED');
    }
    if (path === '/groups') return route.fulfill({ json: { items: [], nextCursor: null } });
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
  await page.goto('/');
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Start a new care circle', exact: true }).click();
  await page.getByLabel('Fictional circle name').fill('Synthetic QA circle');
  await page.getByLabel('Fictional recipient name').fill('Fictional recipient');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  // A half-typed detail is discarded by Skip, not sent.
  await page.getByLabel('Gender').selectOption('FEMALE');
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.getByLabel('I am the person receiving care').check();
  await page.getByLabel('I confirm this is synthetic test data').check();
  await page.getByRole('button', { name: 'Create care circle', exact: true }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0].recipient).toEqual({ name: 'Fictional recipient' });
  expect(posts[0].consent.authorityType).toBe('SELF');
  // A refused request leaves the creator on the consent step with their choices intact.
  await expect(page.getByText('Step 3 of 3 · Consent')).toBeVisible();
  await expect(page.getByLabel('I am the person receiving care')).toBeChecked();
});
