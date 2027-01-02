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
/** The three facts on Today's emergency card; the other details are in the Emergency view. */
const shown = ['Blood group', 'Allergies', 'Conditions'];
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

  // The card on Today shows three facts; each unrecorded one reads "Unknown", and every
  // unrecorded detail is named under them.
  const card = page.locator('.sos'),
    facts = card.locator('.details > div');
  await expect(facts.locator('small')).toHaveText(shown);
  await expect(facts.locator('strong')).toHaveText(shown.map(() => 'Unknown'));
  await expect(card.locator('.details > .unknown')).toHaveCount(shown.length);
  await expect(card.locator('.sos-missing')).toContainText(
    '9 emergency details are missing: ' + [...labels, 'Emergency contacts'].join(', ') + '.',
  );
  // The Emergency view has every detail, each unrecorded one as "Unknown".
  await card.getByRole('button', { name: 'Open emergency view' }).click();
  const emergency = page.getByRole('dialog', { name: 'Emergency' });
  await expect(emergency.locator('.emergency-tile.unknown')).toHaveCount(7);
  await page.keyboard.press('Escape');
  await expect(emergency).toHaveCount(0);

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
  // What was entered is on the card or no longer counted as missing; the rest still is.
  await expect(card.getByText(/^12 Mar 1950 · \d+ years$/)).toBeVisible();
  await expect(facts.locator('strong')).toHaveText(shown.map(() => 'Unknown'));
  await expect(card.locator('.sos-missing')).toContainText(
    '6 emergency details are missing: Blood group, Allergies, Conditions, Preferred hospital, Doctor, Emergency contacts.',
  );
  await card.getByRole('button', { name: 'Open emergency view' }).click();
  await expect(emergency.getByText('Female', { exact: true })).toBeVisible();
  await expect(emergency.getByText('Fictional insurer')).toBeVisible();
  await expect(emergency.locator('.emergency-tile.unknown')).toHaveCount(4);
});

test('the preferred hospital is found with the place picker and saved with its address and pin', async ({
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
    // Place search is set up on this deployment; the map is not, and the picker works without.
    places: { search: true, map: false },
  };
  const patches = [];
  // The circle's saved places: read by the picker and the list, changed by both.
  let saved = [];
  const savedWrites = [];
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
    if (path === '/groups/' + groupId + '/saved-places') {
      if (method === 'GET') return route.fulfill({ json: { items: saved, truncated: false } });
      const body = request.postDataJSON(),
        place = { id: String(900 + saved.length).padStart(24, '0'), groupId, version: 1, ...body };
      savedWrites.push({ kind: 'add', body });
      saved = [...saved, place];
      return route.fulfill({ status: 201, json: place });
    }
    const one = /^\/saved-places\/([a-f0-9]{24})(\/remove)?$/.exec(path);
    if (one) {
      const before = saved.find((place) => place.id === one[1]);
      if (!before) return error(route, 404, 'RESOURCE_NOT_FOUND');
      const ifMatch = request.headers()['if-match'];
      if (one[2]) {
        savedWrites.push({ kind: 'remove', id: before.id, ifMatch });
        saved = saved.filter((place) => place !== before);
        return route.fulfill({ json: { ...before, version: before.version + 1 } });
      }
      const body = request.postDataJSON(),
        after = { id: before.id, groupId, version: before.version + 1, ...body };
      savedWrites.push({ kind: 'change', id: before.id, ifMatch, body });
      saved = saved.map((place) => (place === before ? after : place));
      return route.fulfill({ json: after });
    }
    if (path.endsWith('/place-search/suggestions'))
      return route.fulfill({
        json: {
          suggestions: [
            { placeId: 'ChIJfictional1', name: 'Fictional City Hospital', detail: 'Pune' },
          ],
        },
      });
    if (path.endsWith('/place-search/details'))
      return route.fulfill({
        json: {
          placeId: 'ChIJfictional1',
          address: '12 Fictional Road, Pune',
          latitude: 18.52043,
          longitude: 73.85674,
        },
      });
    if (path === '/groups/' + groupId && method === 'PATCH') {
      const body = request.postDataJSON(),
        place = body.preferredHospitalPlace;
      patches.push(body);
      group = {
        ...group,
        version: group.version + 1,
        recipient: body.recipient,
        preferredHospital: body.preferredHospital,
        // The server stamps the moment the pin was set.
        preferredHospitalPlace:
          place && place.pin ? { ...place, pin: { ...place.pin, setAt: timestamp } } : place,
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

  await page.getByText('Edit recipient and emergency contacts').click();
  await page.getByRole('button', { name: 'Find on map' }).click();
  const picker = page.getByRole('dialog', { name: 'Find the place', exact: true });
  await picker.getByLabel('Search for a place, or paste a map link').fill('fictional hospital');
  await picker.getByRole('button', { name: /Fictional City Hospital/ }).click();
  await expect(picker.getByText('Pin where Google Maps has the place')).toBeVisible();
  // The hospital is a place the circle goes to again: it joins the saved places unless
  // the person unticks it.
  await expect(picker.getByLabel('Save this place for the circle')).toBeChecked();
  await picker.getByRole('button', { name: 'Use this place' }).click();
  await expect(picker).toHaveCount(0);
  expect(savedWrites).toEqual([
    {
      kind: 'add',
      body: {
        name: 'Fictional City Hospital',
        address: '12 Fictional Road, Pune',
        placeId: 'ChIJfictional1',
        pin: { latitude: 18.52043, longitude: 73.85674, source: 'GOOGLE' },
      },
    },
  ]);

  // The place's words are ordinary fields in the form; the pin is named beside them.
  const hospital = page.getByLabel('Fictional hospital', { exact: true }),
    address = page.getByLabel('Hospital address');
  await expect(hospital).toHaveValue('Fictional City Hospital');
  await expect(address).toHaveValue('12 Fictional Road, Pune');
  await expect(
    page.getByText(
      'Pin where Google Maps has the place. The Emergency view gives directions to it.',
    ),
  ).toBeVisible();
  const save = page.getByRole('button', { name: 'Save profile' });
  await save.click();
  await expect(page.getByText('Saved successfully.', { exact: true })).toBeVisible();
  expect(patches).toHaveLength(1);
  expect(patches[0].preferredHospital).toBe('Fictional City Hospital');
  expect(patches[0].preferredHospitalPlace).toEqual({
    address: '12 Fictional Road, Pune',
    placeId: 'ChIJfictional1',
    pin: { latitude: 18.52043, longitude: 73.85674, source: 'GOOGLE' },
  });

  // The Emergency view shows the address and gives directions to the pin.
  await page.locator('.sos').getByRole('button', { name: 'Open emergency view' }).click();
  const emergency = page.getByRole('dialog', { name: 'Emergency' });
  await expect(emergency.getByText('12 Fictional Road, Pune')).toBeVisible();
  await expect(
    emergency.getByRole('link', { name: /^Directions to Fictional City Hospital/ }),
  ).toHaveAttribute(
    'href',
    'https://www.google.com/maps/dir/?api=1&destination=18.52043%2C73.85674&destination_place_id=ChIJfictional1',
  );
  await page.keyboard.press('Escape');
  await expect(emergency).toHaveCount(0);

  // A place without the hospital's name would be dropped by the API, so the form asks for it.
  await hospital.fill('');
  await save.click();
  await expect(
    page.getByText('Add the hospital’s name to save its address or pin.').first(),
  ).toBeVisible();
  expect(patches).toHaveLength(1);
  // With the pin removed and the address emptied, the hospital is cleared whole.
  await page.getByRole('button', { name: 'Remove pin' }).click();
  await address.fill('');
  await save.click();
  await expect.poll(() => patches.length).toBe(2);
  expect(patches[1].preferredHospital).toBeNull();
  expect(patches[1].preferredHospitalPlace).toBeNull();

  // Saved places: the circle's list, with the hospital that was saved from the picker.
  await page.getByText('Saved places', { exact: true }).click();
  const list = page.locator('.saved-place-list');
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list.getByText('Fictional City Hospital')).toBeVisible();
  await expect(list.getByText('Pin where Google Maps has the place')).toBeVisible();
  // Changing a place gives the whole place again, with the version it had.
  await page.getByRole('button', { name: 'Change Fictional City Hospital' }).click();
  const editor = page.getByRole('dialog', { name: 'Change saved place', exact: true });
  const name = editor.getByLabel('Name of the place');
  await expect(name).toHaveValue('Fictional City Hospital');
  // A saved place is known by its name: without one it cannot be saved.
  await name.fill('');
  await expect(editor.getByRole('button', { name: 'Save place' })).toBeDisabled();
  await name.fill('City Hospital (main gate)');
  await editor.getByRole('button', { name: 'Save place' }).click();
  await expect(editor).toHaveCount(0);
  await expect(list.getByText('City Hospital (main gate)')).toBeVisible();
  expect(savedWrites.at(-1)).toMatchObject({
    kind: 'change',
    ifMatch: '"1"',
    body: {
      name: 'City Hospital (main gate)',
      address: '12 Fictional Road, Pune',
      placeId: 'ChIJfictional1',
      pin: { latitude: 18.52043, longitude: 73.85674, source: 'GOOGLE' },
    },
  });
  // Removing asks first and says what it does not touch.
  await page.getByRole('button', { name: 'Remove City Hospital (main gate)' }).click();
  const ask = page.getByRole('dialog', { name: 'Remove this saved place?' });
  await expect(ask).toContainText('Handovers that already use it keep their place.');
  await ask.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByText('No saved places yet.')).toBeVisible();
  expect(savedWrites.at(-1)).toEqual({
    kind: 'remove',
    id: '000000000000000000000900',
    ifMatch: '"2"',
  });
});
