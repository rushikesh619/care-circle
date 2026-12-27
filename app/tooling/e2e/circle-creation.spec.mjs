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

  // Step 1: circle and recipient. The progress line marks it; the title carries the count.
  const progress = page.getByRole('list', { name: 'Create a care circle' });
  // The dot's number is decoration; the name is what is read out.
  const current = progress.locator('[aria-current="step"] .stepper-name');
  await expect(progress.getByRole('listitem')).toHaveCount(3);
  await expect(current).toHaveText('Step 1 of 3: Circle');
  await expect(page.getByText('Step 1 of 3 · Circle and recipient')).toBeVisible();
  await expect(page.getByRole('heading', { name: /Circle and recipient$/ })).toBeVisible();
  // Spaces are not a name: the step says so on the form and stays.
  await page.getByLabel('Fictional circle name').fill('   ');
  await page.getByLabel('Fictional recipient name').fill('Fictional recipient');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.locator('.onboarding-card').getByRole('alert')).toHaveText(
    'Enter a circle name and a recipient name.',
  );
  await page.getByLabel('Fictional circle name').fill('Synthetic QA circle');
  await page.getByRole('button', { name: 'Next', exact: true }).click();

  // Step 2: everything starts unknown; Back keeps what was typed.
  await expect(page.getByText('Step 2 of 3 · Health details (optional)')).toBeVisible();
  // Each step starts at its title, and the complaint from the step before is gone.
  await expect(page.getByRole('heading', { name: /Health details \(optional\)$/ })).toBeFocused();
  await expect(current).toHaveText('Step 2 of 3: Health');
  await expect(progress.locator('.stepper-name').first()).toHaveText('Step 1 of 3: Circle (done)');
  await expect(page.locator('.onboarding-card').getByRole('alert')).toHaveCount(0);
  await expect(page.getByLabel('Gender')).toHaveValue('UNKNOWN');
  await expect(page.getByLabel('Blood group')).toHaveValue('UNKNOWN');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByLabel('Fictional circle name')).toHaveValue('Synthetic QA circle');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByLabel('Date of birth (fictional)').fill('1950-03-12');

  // Allergies and conditions: three answers side by side, starting on "Not sure".
  const allergies = page.getByRole('group', { name: 'Allergies', exact: true }),
    conditions = page.getByRole('group', { name: 'Conditions', exact: true });
  await expect(allergies.getByRole('radio')).toHaveCount(3);
  await expect(allergies.getByLabel('Not sure')).toBeChecked();
  await expect(allergies.getByLabel('Not sure')).toHaveAccessibleDescription(
    'Shown as “Unknown” until someone adds them. Nothing is guessed.',
  );
  await expect(conditions.getByLabel('Not sure')).toBeChecked();
  // Listing with nothing listed is stopped on the form, in words.
  await allergies.getByLabel('Specify fictional details').check();
  await expect(allergies.getByLabel('Allergic to')).toBeVisible();
  await page.getByLabel('Allergic to').fill('   ');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.locator('.onboarding-card').getByRole('alert')).toHaveText(
    'Enter 1–50 allergies.',
  );
  await expect(page.getByText('Step 2 of 3 · Health details (optional)')).toBeVisible();
  // "None known" is a statement of its own: the rows go, and the line under it says what it means.
  await allergies.getByLabel('None known').check();
  await expect(allergies.getByLabel('Allergic to')).toHaveCount(0);
  await expect(allergies.getByLabel('None known')).toHaveAccessibleDescription(
    /^Shown as “None known”, so a reader knows someone checked\./,
  );
  // The two lists are answered separately.
  await expect(conditions.getByLabel('Not sure')).toBeChecked();
  await page.getByRole('button', { name: 'Next', exact: true }).click();

  // Step 3: the notice is read sentence by sentence, with its version on a line of its own.
  await expect(page.getByText('Step 3 of 3 · Consent')).toBeVisible();
  await expect(page.getByRole('heading', { name: /Consent$/, level: 2 })).toBeFocused();
  const notice = page.getByRole('region', { name: 'What you are agreeing to' });
  await expect(notice.getByRole('listitem')).toHaveText([
    /^This circle stores the recipient's name/,
    'Members you invite see them according to their role.',
    'Only fictional test data may be entered.',
  ]);
  await expect(notice.getByText('Test notice synthetic-v1', { exact: true })).toBeVisible();
  // Creating needs both the consent choice and the synthetic-data confirmation.
  const create = page.getByRole('button', { name: 'Create care circle', exact: true });
  await expect(create).toBeDisabled();
  await page.getByLabel('I am acting for them with their agreement').check();
  await expect(create).toBeDisabled();
  await page.getByLabel('I confirm this is synthetic test data').check();
  expect(posts).toHaveLength(0);
  await create.click();

  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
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
  // The card on Today: the age under the name, then blood group, allergies and conditions.
  const card = page.locator('.sos');
  await expect(card.getByText(/^12 Mar 1950 · \d+ years$/)).toBeVisible();
  const facts = card.locator('.details > div');
  await expect(facts.locator('small')).toHaveText(['Blood group', 'Allergies', 'Conditions']);
  await expect(facts.nth(1).locator('strong')).toHaveText('None known');
  await expect(card.locator('.details > .unknown')).toHaveCount(2);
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
