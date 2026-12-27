import { expect, test } from '@playwright/test';
import { goTo } from './shell-actions.mjs';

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
  const posts = [],
    contactSaves = [];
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
    if (path === '/groups/' + groupId + '/emergency-contacts' && method === 'PUT') {
      const body = request.postDataJSON();
      contactSaves.push(body);
      group = {
        ...group,
        version: group.version + 1,
        emergencyContacts: body.contacts.map((c, i) => ({
          ...c,
          id: '00000000000000000000001' + i,
          verifiedAt: null,
        })),
      };
      return route.fulfill({ json: group });
    }
    if (path === '/groups')
      return route.fulfill({ json: { items: group ? [group] : [], nextCursor: null } });
    if (
      path === '/groups/' + groupId + '/invites' ||
      path === '/groups/' + groupId + '/redemptions'
    )
      return route.fulfill({ json: { items: [], nextCursor: null } });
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
  await page.getByRole('button', { name: 'Start a new care circle', exact: true }).click();

  await page.getByLabel('Circle name').fill('Sharma family');
  await page.getByLabel('Name of the person receiving care').fill('Asha Sharma');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByLabel('Date of birth', { exact: true })).toBeVisible();
  await expect(page.getByText(/synthetic|fictional/i)).toHaveCount(0);
  await page.getByRole('button', { name: 'Skip for now' }).click();

  // The notice as it stands, one sentence a line, and its version under it.
  const notice = page.getByRole('region', { name: 'What you are agreeing to' });
  await expect(notice.getByRole('listitem')).toHaveText([
    /^Ovi stores the name of the person receiving care/,
    'Members you invite see them according to their role.',
    /^Create a circle only if you are that person/,
    /withdraw this consent from Privacy\.$/,
  ]);
  await expect(notice.getByText('Notice version v1-draft', { exact: true })).toBeVisible();
  await expect(page.getByText(/synthetic|fictional/i)).toHaveCount(0);
  const create = page.getByRole('button', { name: 'Create care circle', exact: true });
  await page.getByLabel('I am acting for them with their agreement').check();
  await expect(create).toBeDisabled();
  await page.getByLabel('I have read this notice and agree to it.').check();
  await create.click();

  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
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

  // The profile form takes Indian numbers (mobile or landline) and has no fictional labels.
  await page.getByText('Edit recipient and emergency contacts').click();
  await expect(page.getByLabel('Preferred hospital')).toBeVisible();
  await expect(page.getByLabel('TPA helpline type')).toHaveValue('MOBILE');
  // Letters cannot be typed, and a pasted +91 is dropped: the field holds the 10 digits only.
  await page.getByLabel('TPA helpline mobile number').fill('+91 98765abc43210');
  await expect(page.getByLabel('TPA helpline mobile number')).toHaveValue('9876543210');

  // No contacts and nothing changed: there is nothing to save.
  const saveContacts = page.getByRole('button', { name: 'Save contacts' });
  await expect(saveContacts).toHaveCount(0);
  await page.getByRole('button', { name: 'Add contact' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Dr Mehta');
  const mobile = page.getByLabel('Phone mobile number');
  await mobile.fill('3221567890');
  await mobile.blur();
  await expect(page.getByText('Mobile numbers start with 6, 7, 8 or 9.')).toBeVisible();
  await mobile.fill('98765432109999');
  await expect(mobile).toHaveValue('9876543210');
  await expect(page.getByText('Mobile numbers start with 6, 7, 8 or 9.')).toHaveCount(0);

  // One contact can hold more numbers, each with its own type; an extra one can be removed.
  const addNumber = page.getByRole('button', { name: '+ Add another number' });
  await addNumber.click();
  await expect(page.getByLabel('Phone 2 type')).toHaveValue('MOBILE');
  await page.getByLabel('Phone 2 mobile number').fill('8123456789');
  await addNumber.click();
  await page.getByLabel('Phone 3 type').selectOption('LANDLINE');
  await page.getByRole('button', { name: 'Remove Phone 3' }).click();
  await expect(page.getByLabel('Phone 3 type')).toHaveCount(0);

  // A landline keeps the STD code apart and groups the number for reading.
  await page.getByRole('button', { name: 'Add contact' }).click();
  await page.getByLabel('Name', { exact: true }).nth(1).fill('City clinic');
  await page.getByLabel('Phone type').nth(1).selectOption('LANDLINE');
  await page.getByLabel('Phone STD code').fill('020');
  await expect(page.getByLabel('Phone STD code')).toHaveValue('20');
  await page.getByLabel('Phone landline number').fill('2456789');
  await saveContacts.click();
  await expect(
    page.locator('.field-problem', {
      hasText: 'With STD code 020 the landline number has 8 digits.',
    }),
  ).toBeVisible();
  expect(contactSaves).toHaveLength(0);
  await page.getByLabel('Phone landline number').fill('24567890');
  await expect(page.getByLabel('Phone landline number')).toHaveValue('2456 7890');
  await saveContacts.click();
  await expect(page.getByText('Saved successfully.').first()).toBeVisible();
  expect(contactSaves).toEqual([
    {
      contacts: [
        {
          name: 'Dr Mehta',
          category: 'DOCTOR',
          phone: '+919876543210',
          otherPhones: ['+918123456789'],
          priority: 1,
        },
        { name: 'City clinic', category: 'DOCTOR', phone: '+91 20 24567890', priority: 2 },
      ],
    },
  ]);
  await expect(saveContacts).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Confirm contact' }).first()).toBeVisible();

  // The success note goes away with the next change, and a refused contact says what to fix.
  const saved = page.getByText('Saved successfully.', { exact: true });
  await expect(saved).toBeVisible();
  await page.getByRole('button', { name: 'Add contact' }).click();
  await expect(saved).toHaveCount(0);
  await page.getByLabel('Name', { exact: true }).nth(2).fill('Ambi');
  await page.getByLabel('Category').nth(2).selectOption('AMBULANCE');
  await page.getByLabel('Phone type').nth(2).selectOption('PUBLIC');
  await saveContacts.click();
  await expect(
    page.getByText(/Contact 3 \(Ambi\): 112 is a public emergency number/),
  ).toBeVisible();
  await expect(saved).toHaveCount(0);
  expect(contactSaves).toHaveLength(1);
  await page.getByLabel('Name', { exact: true }).nth(2).fill('Public ambulance');
  await saveContacts.click();
  await expect(saved).toBeVisible();
  expect(contactSaves).toHaveLength(2);

  // The invite dialog asks for people's own email addresses, not "test" ones.
  await goTo(page, 'Team');
  await page.getByRole('button', { name: 'Invite someone' }).click();
  const invite = page.getByRole('dialog', { name: 'Invite a member' });
  await invite.getByRole('radio', { name: /^Invite by email/ }).check();
  await expect(invite.getByLabel('Email addresses')).toBeVisible();
  await expect(invite.getByText('An invitation lasts 72 hours.', { exact: true })).toBeVisible();
  await expect(page.getByText(/test email|test version|synthetic|fictional/i)).toHaveCount(0);
});

test('registering and asking for a password reset in the real flow use everyday wording', async ({
  page,
}) => {
  await page.route('**/health/live', (route) =>
    route.fulfill({ json: { status: 'ok', stage: 'synthetic-atlas', dataMode: 'real' } }),
  );
  await page.route('**/api/v2/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v2', '');
    if (path === '/auth/refresh') return error(route, 401, 'SESSION_REVOKED');
    if (path === '/auth/register') return route.fulfill({ status: 202 });
    if (path === '/auth/password-reset/request') return route.fulfill({ status: 204 });
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
  await page.goto('/');
  await expect(page).toHaveTitle('Ovi');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  const rule = page.getByText('12 characters or more', { exact: true }),
    leftovers = page.getByText(/development operator|test account|synthetic|fictional/i);
  // Signing in repeats a password that already exists, so no rule is shown under it.
  await expect(rule).toHaveCount(0);

  await page.getByRole('button', { name: 'Create an account' }).click();
  await expect(rule).toBeVisible();
  await expect(page.getByLabel('Password')).toHaveAccessibleDescription('12 characters or more');
  await page.getByLabel('Your name').fill('Priya');
  await page.getByLabel('Email address').fill('priya@gmail.com');
  await page.getByLabel('Password').fill('a-long-unique-password');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible();
  await expect(
    page.getByText(/^If this address can register, a verification code is on its way\./),
  ).toBeVisible();
  await expect(leftovers).toHaveCount(0);
  // The password typed a moment ago is kept: neither the field nor its rule is shown again.
  await expect(page.getByLabel('Password')).toHaveCount(0);
  await expect(rule).toHaveCount(0);
  // What Ovi is not stays on screen, as a quiet line under the form.
  await expect(page.getByText('It is not an emergency or medical service.')).toBeVisible();

  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByLabel('Email address').fill('priya@gmail.com');
  await page.getByRole('button', { name: 'Request reset code' }).click();
  await expect(page.getByRole('heading', { name: 'Confirm password reset' })).toBeVisible();
  await expect(
    page.getByText(/^If an account exists for this address, a reset code is on its way\./),
  ).toBeVisible();
  await expect(leftovers).toHaveCount(0);
  await expect(rule).toBeVisible();
  await expect(page.getByLabel('New password')).toHaveAccessibleDescription(
    '12 characters or more',
  );
  await expect(page.getByText('priya@gmail.com', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Email address')).toHaveCount(0);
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
