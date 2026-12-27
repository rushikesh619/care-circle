import { expect, test } from '@playwright/test';

// Care recipient profile and SOS card (Phase 5a, AC-09): nothing recorded reads "Unknown" on
// every field, and the profile form saves only what was entered. Every API call is mocked.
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
const labels = [
  'Date of birth',
  'Gender',
  'Blood group',
  'Allergies',
  'Conditions',
  'Preferred hospital',
  'Doctor',
  'Insurance',
];

test('SOS shows every unrecorded field as Unknown and the profile saves only what was entered', async ({
  page,
}) => {
  let group = {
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
  const patches = [];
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
    if (path === '/groups') return route.fulfill({ json: { items: [group], nextCursor: null } });
    if (path === '/groups/' + groupId && method === 'PATCH') {
      const body = request.postDataJSON();
      patches.push({ body, ifMatch: request.headers()['if-match'] });
      group = {
        ...group,
        version: group.version + 1,
        name: body.name,
        recipient: body.recipient,
        preferredHospital: body.preferredHospital,
        insurance: body.insurance,
      };
      return route.fulfill({ json: group });
    }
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
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
  await page.goto('/');
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();

  const rows = page.locator('.sos .details > div');
  await expect(rows.locator('small')).toHaveText(labels);
  await expect(rows.locator('strong')).toHaveText(labels.map(() => 'Unknown'));
  await expect(page.locator('.sos .details > .unknown')).toHaveCount(labels.length);

  await page.getByText('Edit recipient and emergency contacts').click();
  await expect(page.getByLabel('Date of birth (fictional)')).toHaveValue('');
  await expect(page.getByLabel('Gender')).toHaveValue('UNKNOWN');
  // Allergies and conditions are answered with the same three-way control as in the wizard;
  // an unrecorded list opens on "Not sure".
  for (const title of ['Allergies', 'Conditions']) {
    const list = page.getByRole('group', { name: title, exact: true });
    await expect(list.getByRole('radio')).toHaveCount(3);
    await expect(list.getByLabel('Not sure')).toBeChecked();
    await expect(list.getByRole('combobox')).toHaveCount(0);
  }
  await page.getByLabel('Date of birth (fictional)').fill('1950-03-12');
  await page.getByLabel('Gender').selectOption('FEMALE');
  await page.getByLabel('Insurer').fill('  Fictional insurer ');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByText('Saved successfully.', { exact: true })).toBeVisible();

  expect(patches).toHaveLength(1);
  expect(patches[0].ifMatch).toBe('"1"');
  // Fields left alone go out as unknown (null or UNKNOWN), never as a guessed value.
  expect(patches[0].body).toEqual({
    name: 'Synthetic QA circle',
    recipient: {
      name: 'Fictional recipient',
      dob: '1950-03-12',
      gender: 'FEMALE',
      bloodGroup: 'UNKNOWN',
      allergies: null,
      chronicConditions: null,
    },
    preferredHospital: null,
    insurance: { provider: 'Fictional insurer' },
  });
  await expect(rows.locator('strong')).toHaveText([
    /^12 Mar 1950 · \d+ years$/,
    'Female',
    'Unknown',
    'Unknown',
    'Unknown',
    'Unknown',
    'Unknown',
    'Fictional insurer',
  ]);
  await expect(page.locator('.sos .details > .unknown')).toHaveCount(5);
});
