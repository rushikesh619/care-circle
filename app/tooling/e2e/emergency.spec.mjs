import { expect, test } from '@playwright/test';
import { openSettings } from './shell-actions.mjs';

// Emergency view (UI/UX step 3): the full-screen page behind the SOS button. Every API call is
// mocked. Call links exist only in the real flow, which a test selects by answering
// /health/live the way a stage or production server does.

const userId = '000000000000000000000001',
  groupId = '000000000000000000000002',
  timestamp = '2026-12-09T12:00:00Z';
const ANDROID =
    'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  IPHONE =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const token =
  'test.' +
  Buffer.from(
    JSON.stringify({ sub: userId, sid: userId, exp: Math.floor(Date.now() / 1000) + 900 }),
  ).toString('base64url') +
  '.test';

/** A circle with nothing recorded beyond the recipient's name. */
const bareGroup = (role = 'FAMILY_MEMBER') => ({
  id: groupId,
  version: 1,
  membershipVersion: 1,
  name: 'Synthetic QA circle',
  timezone: 'Asia/Kolkata',
  recipient: { name: 'Fictional recipient' },
  emergencyContacts: [],
  role,
  updatedAt: timestamp,
});
const contact = (n, name, category, phone, priority, extra = {}) => ({
  id: String(n).padStart(24, '0'),
  name,
  category,
  phone,
  priority,
  ...extra,
});
/** A circle with every emergency detail recorded, in the real flow's phone format. */
const fullGroup = () => ({
  ...bareGroup(),
  recipient: {
    name: 'Fictional recipient',
    dob: '1950-03-04',
    gender: 'FEMALE',
    bloodGroup: 'B+',
    allergies: [{ name: 'Penicillin', details: 'Rash' }],
    chronicConditions: [],
  },
  emergencyContacts: [
    contact(41, 'Asha', 'FAMILY', '+919876543210', 1, {
      otherPhones: ['+91 20 24567890'],
      notes: 'Daughter',
    }),
    contact(42, 'Dr Rao', 'DOCTOR', '+91 20 26123456', 2),
    contact(43, 'Public ambulance', 'AMBULANCE', '108', 3),
    contact(44, 'Public emergency', 'AMBULANCE', '112', 4),
    contact(45, 'Older record', 'HOSPITAL', '+12025550123', 5),
  ],
  preferredHospital: 'Ruby Hall Clinic, Pune',
  insurance: { provider: 'Star Health', policyNumber: 'P-700/2026', tpaPhone: '+91 22 23456789' },
});
const medicine = (n, name, dosage, instructions, isActive) => ({
  id: String(n).padStart(24, '0'),
  groupId,
  version: 1,
  scheduleVersion: 1,
  timezone: 'Asia/Kolkata',
  isActive,
  updatedAt: timestamp,
  name,
  dosage,
  instructions,
  source: 'Fictional clinician',
  startAt: timestamp,
  frequencyType: 'FIXED_TIMES',
  fixedTimes: ['08:00'],
});

function error(route, status, code) {
  return route.fulfill({
    status,
    json: { error: { code, message: code, details: {}, requestId: 'synthetic-qa' } },
  });
}

/** Signs in to one care circle. `options.real` selects the real flow. */
async function workspace(page, group, options = {}) {
  if (options.real)
    await page.route('**/health/live', (route) =>
      route.fulfill({ json: { status: 'ok', dataMode: 'real' } }),
    );
  await page.route('**/api/v2/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v2/auth/refresh') return error(route, 401, 'SESSION_REVOKED');
    if (path === '/api/v2/auth/login')
      return route.fulfill({
        json: {
          accessToken: token,
          expiresIn: 900,
          user: { id: userId, name: 'QA user', timezone: 'Asia/Kolkata', mfaEnabled: false },
        },
      });
    if (path === '/api/v2/groups')
      return route.fulfill({ json: { items: [group], nextCursor: null } });
    if (path === '/api/v2/groups/' + groupId + '/snapshot')
      return route.fulfill({
        json: {
          snapshotId: '11111111-1111-4111-8111-111111111111',
          serverTime: options.serverTime ?? timestamp,
          group,
          tasks: [],
          medications: options.medications ?? [],
          doseLogs: [],
          truncated: false,
          members: [{ userId, name: 'QA user', role: group.role, version: 1 }],
        },
      });
    if (path === '/api/v2/notifications/unread-count')
      return route.fulfill({ json: { count: 0, capped: false } });
    if (path === '/api/v2/groups/' + groupId + '/tasks')
      return route.fulfill({ json: { items: [], nextCursor: null } });
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
  await page.goto('/');
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
}

const sos = (page) => page.getByRole('button', { name: 'SOS: emergency details' });
const view = (page) => page.getByRole('dialog', { name: 'Emergency' });

test('SOS opens over the page in use, offers no call links in the synthetic flow, and closes back', async ({
  page,
}) => {
  await workspace(page, bareGroup());
  // Something half-typed on another page: the view must not disturb it.
  await openSettings(page);
  await page.getByLabel('Display name').fill('Half-typed name');
  await sos(page).click();
  const emergency = view(page);
  await expect(emergency.getByText('Fictional recipient', { exact: true })).toBeVisible();
  await expect(emergency.getByText('Last updated')).toBeVisible();
  // Test numbers are fictional: nothing can be dialled, and the view says so.
  await expect(emergency.getByText('Calling is switched off in this staging app')).toBeVisible();
  await expect(emergency.locator('a[href^="tel:"]')).toHaveCount(0);
  await expect(emergency.getByText('No emergency contacts are recorded.')).toBeVisible();
  await expect(emergency.getByText('No current medicines are recorded.')).toBeVisible();
  // Nothing recorded reads "Unknown" and is counted, never filled in.
  await expect(emergency.locator('.emergency-tile.unknown')).toHaveCount(7);
  await expect(emergency.getByRole('link', { name: /Directions/ })).toHaveCount(0);
  await expect(emergency.getByRole('note')).toContainText(
    '9 emergency details are missing: Date of birth, Gender, Blood group, Allergies, Conditions, Preferred hospital, Doctor, Insurance, Emergency contacts.',
  );
  // Escape closes it, focus returns to SOS and the page behind is as it was.
  await page.keyboard.press('Escape');
  await expect(emergency).toHaveCount(0);
  await expect(sos(page)).toBeFocused();
  await expect(page.getByLabel('Display name')).toHaveValue('Half-typed name');
});

test.describe('real flow on an Android phone', () => {
  test.use({ userAgent: ANDROID });

  test('call buttons in order, critical details, medicines, directions and insurance', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      globalThis.copied = [];
      Object.defineProperty(globalThis.navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async (text) => void globalThis.copied.push(text) },
      });
    });
    await workspace(page, fullGroup(), {
      real: true,
      medications: [
        medicine(31, 'Metformin', '500 mg', 'After food', true),
        medicine(32, 'Amlodipine', '5 mg', 'Morning', true),
        medicine(33, 'Stopped tablet', '1 tablet', 'Stopped', false),
      ],
    });
    await sos(page).click();
    const emergency = view(page);

    // 112 first, then the ambulance, then the others by priority. The saved "112" contact is
    // not repeated under the button.
    await expect(emergency.getByRole('link', { name: /^Call 112/ })).toHaveAttribute(
      'href',
      'tel:112',
    );
    await expect(
      emergency.getByText('Call buttons open the dialler on this device.'),
    ).toBeVisible();
    const calls = emergency.locator('.emergency-calls > li');
    await expect(calls.locator('.emergency-call-who strong')).toHaveText([
      'Public ambulance',
      'Asha',
      'Dr Rao',
      'Older record',
    ]);
    await expect(calls.nth(1)).toContainText('Family · Daughter');
    const hrefs = {
      'Call Public ambulance on 108': 'tel:108',
      'Call Asha on +91 98765 43210': 'tel:+919876543210',
      'Call Asha on 020 2456 7890': 'tel:+912024567890',
      'Call Dr Rao on 020 2612 3456': 'tel:+912026123456',
    };
    for (const [name, href] of Object.entries(hrefs))
      await expect(emergency.getByRole('link', { name, exact: true })).toHaveAttribute(
        'href',
        href,
      );
    // A number that is not a complete Indian number is shown, but cannot be dialled from here.
    await expect(calls.nth(3)).toContainText('+12025550123');
    await expect(calls.nth(3).getByRole('link')).toHaveCount(0);

    // Critical details and current medicines (stopped ones are left out).
    await expect(emergency.locator('.emergency-tile-large')).toContainText('B+');
    await expect(emergency.getByText('Reaction: Rash')).toBeVisible();
    await expect(emergency.getByText('None known')).toBeVisible();
    await expect(emergency.locator('.emergency-medicines > li strong')).toHaveText([
      'Amlodipine',
      'Metformin',
    ]);
    await expect(emergency.getByText('500 mg · After food')).toBeVisible();

    // Directions hand the hospital's name to the maps app in a new tab; nothing else is sent.
    const directions = emergency.getByRole('link', {
      name: /^Directions to Ruby Hall Clinic, Pune/,
    });
    await expect(directions).toHaveAttribute(
      'href',
      'https://www.google.com/maps/dir/?api=1&destination=Ruby%20Hall%20Clinic%2C%20Pune',
    );
    await expect(directions).toHaveAttribute('target', '_blank');
    await expect(directions).toHaveAttribute('rel', 'noopener noreferrer');

    // Insurance: the policy number can be copied and the helpline called.
    await emergency.getByRole('button', { name: 'Copy policy number' }).click();
    await expect(emergency.getByRole('status')).toHaveText('Policy number copied.');
    expect(await page.evaluate(() => globalThis.copied)).toEqual(['P-700/2026']);
    await expect(emergency.getByRole('link', { name: /^Call the TPA helpline/ })).toHaveAttribute(
      'href',
      'tel:+912223456789',
    );
    // Everything is recorded, so nothing is reported missing.
    await expect(emergency.getByRole('note')).toHaveCount(0);
  });

  test('sharing asks first, then hands plain text to the share sheet', async ({ page }) => {
    await page.addInitScript(() => {
      globalThis.shared = [];
      Object.defineProperty(globalThis.navigator, 'share', {
        configurable: true,
        value: async (data) => void globalThis.shared.push(data),
      });
    });
    await workspace(page, fullGroup(), {
      real: true,
      medications: [medicine(31, 'Metformin', '500 mg', 'After food', true)],
    });
    await sos(page).click();
    const emergency = view(page);
    const share = emergency.getByRole('button', { name: 'Share emergency details' });
    await share.click();
    const question = page.getByRole('dialog', { name: 'Share emergency details?' });
    await expect(question).toContainText('cannot be taken back once sent');
    // The question is a small dialog of its own, drawn outside the Emergency view: none of the
    // view's layout (no padding, a red capital heading) applies to it, and nothing is cut off.
    expect(await question.evaluate((el) => el.parentElement === globalThis.document.body)).toBe(
      true,
    );
    await expect(question.getByRole('heading', { name: 'Share emergency details?' })).toHaveCSS(
      'text-transform',
      'none',
    );
    const frame = await question.boundingBox();
    for (const part of [
      question.getByText('cannot be taken back once sent', { exact: false }),
      question.getByRole('button', { name: 'Cancel' }),
      question.getByRole('button', { name: 'Choose where to share' }),
    ]) {
      const box = await part.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(frame.x + 12);
      expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width - 12);
      expect(box.y + box.height).toBeLessThanOrEqual(frame.y + frame.height - 8);
    }
    await question.getByRole('button', { name: 'Cancel' }).click();
    await expect(question).toHaveCount(0);
    expect(await page.evaluate(() => globalThis.shared)).toEqual([]);
    // The Emergency view is still open behind the question.
    await expect(emergency).toBeVisible();

    await share.click();
    await question.getByRole('button', { name: 'Choose where to share' }).click();
    await expect.poll(() => page.evaluate(() => globalThis.shared.length)).toBe(1);
    const [sent] = await page.evaluate(() => globalThis.shared);
    expect(sent.title).toBe('Emergency details: Fictional recipient');
    expect(sent.text.split('\n')).toEqual(
      expect.arrayContaining([
        'Emergency details: Fictional recipient',
        'Blood group: B+',
        'Allergies: Penicillin — Rash',
        'Conditions: None known',
        'Preferred hospital: Ruby Hall Clinic, Pune',
        '- Metformin, 500 mg',
        '- Asha (Family): +91 98765 43210 / 020 2456 7890',
      ]),
    );
    expect(sent.text).toMatch(/Last updated .+\.$/);
  });

  test('where the device cannot share, the details are copied instead', async ({ page }) => {
    await page.addInitScript(() => {
      globalThis.copied = [];
      Object.defineProperty(globalThis.navigator, 'share', {
        configurable: true,
        value: undefined,
      });
      Object.defineProperty(globalThis.navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async (text) => void globalThis.copied.push(text) },
      });
    });
    await workspace(page, fullGroup(), { real: true });
    await sos(page).click();
    const emergency = view(page);
    await emergency.getByRole('button', { name: 'Share emergency details' }).click();
    await page.getByRole('button', { name: 'Choose where to share' }).click();
    await expect(emergency.getByRole('status')).toHaveText(
      'Copied. Paste the details into a message.',
    );
    const [text] = await page.evaluate(() => globalThis.copied);
    expect(text).toContain('Emergency details: Fictional recipient');
    expect(text).toContain('Current medicines: none recorded');
  });
});

test.describe('real flow on an iPhone', () => {
  test.use({ userAgent: IPHONE });

  test('directions open Apple Maps', async ({ page }) => {
    await workspace(page, fullGroup(), { real: true });
    await sos(page).click();
    await expect(view(page).getByRole('link', { name: /^Directions to/ })).toHaveAttribute(
      'href',
      'https://maps.apple.com/?daddr=Ruby%20Hall%20Clinic%2C%20Pune',
    );
  });
});

test('directions go to the hospital’s pin when it has one, and its address is shown', async ({
  page,
}) => {
  await workspace(page, {
    ...fullGroup(),
    preferredHospitalPlace: {
      address: 'Sassoon Road, Pune',
      placeId: 'ChIJfictional1',
      pin: { latitude: 18.5335, longitude: 73.877, source: 'PERSON', setAt: timestamp },
    },
  });
  await sos(page).click();
  const emergency = view(page);
  await expect(emergency.getByText('Sassoon Road, Pune')).toBeVisible();
  // The position, and the place id so that the maps app shows the hospital by name.
  await expect(
    emergency.getByRole('link', { name: /^Directions to Ruby Hall Clinic, Pune/ }),
  ).toHaveAttribute(
    'href',
    'https://www.google.com/maps/dir/?api=1&destination=18.5335%2C73.877&destination_place_id=ChIJfictional1',
  );
});

const todayCard = (page) => page.getByRole('article', { name: 'Fictional recipient' });

test('Today’s emergency card: three facts and the first two to call, each with its default number', async ({
  page,
}) => {
  await workspace(page, fullGroup(), { real: true });
  const card = todayCard(page);
  await expect(card.getByText(/^4 Mar 1950 · \d+ years$/)).toBeVisible();
  const facts = card.locator('.details > div');
  await expect(facts.locator('small')).toHaveText(['Blood group', 'Allergies', 'Conditions']);
  await expect(facts.nth(0).locator('strong')).toHaveText('B+');
  await expect(facts.nth(1)).toContainText('Penicillin');
  await expect(facts.nth(1)).toContainText('Reaction: Rash');
  await expect(facts.nth(2).locator('strong')).toHaveText('None known');

  // The Emergency view's order: the ambulance contact first although it was saved third, then
  // the others as saved. A contact that holds only 112 is not a line of its own.
  const calls = card.getByRole('list', { name: 'First to call' }).getByRole('listitem');
  await expect(calls).toHaveCount(2);
  await expect(calls.nth(0)).toContainText('Public ambulance');
  await expect(
    calls.nth(0).getByRole('link', { name: 'Call Public ambulance on 108' }),
  ).toHaveAttribute('href', 'tel:108');
  // One button per contact: its default number, written on the button.
  await expect(calls.nth(1)).toContainText('Asha');
  await expect(calls.nth(1)).toContainText('Family · Daughter');
  const asha = calls.nth(1).getByRole('link', { name: 'Call Asha on +91 98765 43210' });
  await expect(asha).toHaveAttribute('href', 'tel:+919876543210');
  await expect(asha).toHaveText('+91 98765 43210');
  await expect(calls.nth(1)).toContainText('1 more number in the emergency view');
  await expect(card.getByRole('link')).toHaveCount(2);
  // Everything is recorded, so nothing is listed as missing.
  await expect(card.locator('.sos-missing')).toHaveCount(0);

  // The rest is one press away: every contact and every number.
  await card.getByRole('button', { name: 'See all 4 contacts' }).click();
  const emergency = view(page);
  await expect(emergency.getByRole('link', { name: 'Call Asha on 020 2456 7890' })).toBeVisible();
  await expect(emergency.getByText('Dr Rao')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(emergency).toHaveCount(0);
  await card.getByRole('button', { name: 'Open emergency view' }).click();
  await expect(emergency).toBeVisible();
  expect(
    await page.evaluate(() => globalThis.document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize().width);
});

test('Today’s emergency card shows numbers as text in the synthetic flow', async ({ page }) => {
  await workspace(page, fullGroup());
  const card = todayCard(page);
  const calls = card.getByRole('list', { name: 'First to call' }).getByRole('listitem');
  await expect(calls).toHaveCount(2);
  await expect(calls.nth(0)).toContainText('108');
  await expect(calls.nth(1)).toContainText('+91 98765 43210');
  await expect(card.getByRole('link')).toHaveCount(0);
  await expect(card.locator('a[href^="tel:"]')).toHaveCount(0);
});

test('Today’s emergency card names what is missing and leads an editor to it', async ({ page }) => {
  await workspace(page, bareGroup('FAMILY_MEMBER'));
  const card = todayCard(page);
  await expect(card.locator('.details > .unknown')).toHaveCount(3);
  await expect(card.getByText('No emergency contacts are saved.')).toBeVisible();
  await expect(card.getByRole('list', { name: 'First to call' })).toHaveCount(0);
  await expect(card.getByRole('button', { name: /^See all/ })).toHaveCount(0);
  await expect(card.locator('.sos-missing')).toContainText(
    '9 emergency details are missing: Date of birth, Gender, Blood group, Allergies, Conditions, Preferred hospital, Doctor, Insurance, Emergency contacts.',
  );
  await card.getByRole('button', { name: 'Add missing details' }).click();
  const editor = page.locator('details.profile-editor');
  await expect(editor).toHaveAttribute('open', '');
  await expect(editor.getByRole('button', { name: 'Save profile' })).toBeVisible();
});

test('a caregiver’s emergency card says what is missing without an editor', async ({ page }) => {
  await workspace(page, bareGroup('CAREGIVER'));
  const card = todayCard(page);
  await expect(card.locator('.sos-missing')).toContainText('9 emergency details are missing');
  await expect(card.getByRole('button', { name: 'Add missing details' })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Open emergency view' })).toBeVisible();
});

test('"Add now" opens the profile editor for family; a caregiver is told what is missing only', async ({
  page,
}) => {
  await workspace(page, bareGroup('FAMILY_MEMBER'));
  await page.getByRole('button', { name: 'Handovers', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Handovers', exact: true })).toBeVisible();
  await sos(page).click();
  await view(page).getByRole('button', { name: 'Add now' }).click();
  await expect(view(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  const editor = page.locator('details.profile-editor');
  await expect(editor).toHaveAttribute('open', '');
  await expect(editor.locator('summary')).toBeFocused();
  await expect(editor).toBeInViewport();
  // The request is carried out once: closing the editor and coming back leaves it closed.
  await editor.locator('summary').click();
  await page.getByRole('button', { name: 'Handovers', exact: true }).click();
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await expect(page.locator('details.profile-editor')).not.toHaveAttribute('open', '');
});

test('a caregiver sees what is missing but cannot be sent to an editor they do not have', async ({
  page,
}) => {
  await workspace(page, bareGroup('CAREGIVER'));
  await sos(page).click();
  await expect(view(page).getByRole('note')).toContainText('9 emergency details are missing');
  await expect(view(page).getByRole('button', { name: 'Add now' })).toHaveCount(0);
});

test('offline: SOS still opens, says how old the details are and offers no editing', async ({
  page,
  context,
}) => {
  // Records synced just now: the offline copy is shown for up to 24 hours.
  await workspace(page, bareGroup(), { serverTime: new Date().toISOString() });
  await context.setOffline(true);
  await expect(page.getByText('Fictional recipient · Offline')).toBeVisible();
  await sos(page).click();
  const emergency = view(page);
  await expect(emergency.getByText('Offline · last synced')).toBeVisible();
  await expect(emergency.getByRole('note')).toContainText('9 emergency details are missing');
  await expect(emergency.getByRole('button', { name: 'Add now' })).toHaveCount(0);
  await emergency.getByRole('button', { name: 'Close' }).click();
  await expect(emergency).toHaveCount(0);
});
