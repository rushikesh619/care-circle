import { expect, test } from '@playwright/test';
import { closeFilters, openFilters } from './shell-actions.mjs';

// Handovers (UI/UX step 5): compact cards with one main action and a menu, a details panel, a
// create and edit panel, and dialogs for assigning, declining, cancelling, notes and outcomes.
// Every API call is mocked; the mock keeps the handovers in memory and applies each write.

const me = '000000000000000000000001',
  groupId = '000000000000000000000002',
  asha = '000000000000000000000003',
  sunita = '000000000000000000000004',
  recipient = '000000000000000000000005',
  timestamp = '2026-12-09T12:00:00Z';
const ANDROID =
    'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  IPHONE =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const token =
  'test.' +
  Buffer.from(
    JSON.stringify({ sub: me, sid: me, exp: Math.floor(Date.now() / 1000) + 900 }),
  ).toString('base64url') +
  '.test';
const id = (n) => String(n).padStart(24, '0');
/** A day on the device's calendar, this many days from today ("YYYY-MM-DD"). */
function dayFromToday(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const two = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate());
}
// A handover is planned for today or later, so the tests plan one a few days ahead.
const SOON = dayFromToday(3);

const task = (n, title, patch = {}) => ({
  id: id(n),
  groupId,
  version: 1,
  assignmentVersion: 1,
  scheduleVersion: 1,
  createdBy: asha,
  type: 'APPOINTMENT',
  title,
  scheduledAt: timestamp,
  assigneeId: null,
  assignmentStatus: 'UNASSIGNED',
  executionStatus: 'NOT_STARTED',
  isOverdue: false,
  requiresDocumentUpload: false,
  prerequisiteDocIds: [],
  checklist: [],
  updatedAt: timestamp,
  ...patch,
});
const mine = (status) => ({ assigneeId: me, assignmentStatus: status });

function newState(role, tasks) {
  return {
    role,
    tasks,
    notes: {},
    writes: [],
    // What this deployment offers the place picker (absent: places are typed), and what the
    // picker asked of place search.
    places: null,
    searches: [],
    // The circle's saved places, and what was added to them.
    saved: [],
    savedWrites: [],
    listQueries: [],
    // The next write is answered with this error once, then cleared.
    refuseNext: null,
    listFails: false,
    stepUps: [],
    revision: null,
  };
}

function error(route, status, code) {
  return route.fulfill({
    status,
    json: { error: { code, message: code, details: {}, requestId: 'synthetic-qa' } },
  });
}

async function workspace(page, state) {
  const group = {
    id: groupId,
    version: 1,
    membershipVersion: 1,
    name: 'Synthetic QA circle',
    timezone: 'Asia/Kolkata',
    recipient: { name: 'Fictional recipient' },
    emergencyContacts: [],
    role: state.role,
    updatedAt: timestamp,
    ...(state.places ? { places: state.places } : {}),
  };
  const members = [
    { userId: me, name: 'QA user', role: state.role, version: 1 },
    { userId: asha, name: 'Asha Kulkarni', role: 'FAMILY_MEMBER', version: 1 },
    { userId: sunita, name: 'Sunita Pawar', role: 'CAREGIVER', version: 1 },
    { userId: recipient, name: 'Fictional recipient', role: 'CARE_RECIPIENT', version: 1 },
  ];
  await page.route('**/api/v2/**', async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname.replace('/api/v2', ''),
      method = request.method();
    const json = (body) => route.fulfill({ json: body });
    if (path === '/auth/refresh') return error(route, 401, 'SESSION_REVOKED');
    if (path === '/auth/login')
      return json({
        accessToken: token,
        expiresIn: 900,
        user: { id: me, name: 'QA user', timezone: 'Asia/Kolkata', mfaEnabled: true },
      });
    if (path === '/auth/mfa/step-up') {
      state.stepUps.push(request.postDataJSON());
      return route.fulfill({ status: 204 });
    }
    if (path === '/groups') return json({ items: [group], nextCursor: null });
    if (path === '/groups/' + groupId + '/snapshot')
      return json({
        snapshotId: '11111111-1111-4111-8111-111111111111',
        serverTime: new Date().toISOString(),
        group,
        tasks: state.tasks,
        medications: [],
        doseLogs: [],
        truncated: false,
        members,
      });
    if (path === '/groups/' + groupId + '/sync-status')
      return json({ membershipVersion: 1, revision: state.revision });
    if (path === '/notifications/unread-count') return json({ count: 0, capped: false });
    if (path === '/groups/' + groupId + '/documents') return json({ items: [], nextCursor: null });
    if (path === '/groups/' + groupId + '/saved-places') {
      if (method === 'GET') return json({ items: state.saved, truncated: false });
      const body = request.postDataJSON(),
        place = { id: id(700 + state.saved.length), groupId, version: 1, ...body };
      state.savedWrites.push({ body, key: request.headers()['idempotency-key'] ?? null });
      state.saved = [...state.saved, place];
      return route.fulfill({ status: 201, json: place });
    }
    const found = /^\/tasks\/([a-f0-9]{24})(\/[a-z]+)?$/.exec(path);
    const t = found ? state.tasks.find((x) => x.id === found[1]) : null;
    if (method === 'GET') {
      if (path === '/groups/' + groupId + '/tasks') {
        state.listQueries.push(url.searchParams);
        if (state.listFails) return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
        const type = url.searchParams.get('type'),
          status = url.searchParams.get('executionStatus'),
          overdue = url.searchParams.get('isOverdue') === 'true';
        return json({
          items: state.tasks.filter(
            (x) =>
              (!type || x.type === type) &&
              (!status || x.executionStatus === status) &&
              (!overdue || x.isOverdue),
          ),
          nextCursor: null,
        });
      }
      if (t && !found[2]) return json(t);
      if (t && found[2] === '/notes')
        return json({ items: state.notes[t.id] ?? [], nextCursor: null });
      return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
    }
    // Place search saves nothing, so it is not among the writes.
    const search = /\/place-search\/(suggestions|details|link)$/.exec(path);
    if (search) {
      state.searches.push({ kind: search[1], body: request.postDataJSON() });
      if (search[1] === 'suggestions')
        return json({
          suggestions: [
            {
              placeId: 'ChIJfictional1',
              name: 'Fictional City Lab',
              detail: 'Fictional Road, Pune',
            },
            { placeId: 'ChIJfictional2', name: 'Fictional Clinic' },
          ],
        });
      if (search[1] === 'details')
        return json({
          placeId: 'ChIJfictional1',
          address: '12 Fictional Road, Pune',
          latitude: 18.52043,
          longitude: 73.85674,
        });
      return json({ position: { latitude: 18.5335, longitude: 73.877 }, name: 'Fictional Clinic' });
    }
    // Writes: recorded, optionally refused once, then applied to the handovers in memory.
    const body = request.postDataJSON();
    state.writes.push({
      method,
      path,
      body,
      ifMatch: request.headers()['if-match'] ?? null,
      key: request.headers()['idempotency-key'] ?? null,
    });
    if (state.refuseNext) {
      const refusal = state.refuseNext;
      state.refuseNext = null;
      return error(route, refusal.status, refusal.code);
    }
    if (path === '/groups/' + groupId + '/tasks') {
      const created = task(100 + state.tasks.length, body.title, {
        createdBy: me,
        type: body.type,
        scheduledAt: body.scheduledAt,
        ...(body.description ? { description: body.description } : {}),
        ...(body.location ? { location: body.location } : {}),
        requiresDocumentUpload: body.requiresDocumentUpload,
        checklist: body.checklist.map((item, i) => ({
          id: id(900 + i),
          label: item.label,
          isDone: false,
          modifiedAt: timestamp,
        })),
        ...(body.assigneeId
          ? { assigneeId: body.assigneeId, assignmentStatus: 'PENDING_ACCEPTANCE' }
          : {}),
      });
      state.tasks = [created, ...state.tasks];
      return route.fulfill({ status: 201, json: created });
    }
    if (!t) return error(route, 404, 'NOT_FOUND');
    const action = found[2] ?? '';
    t.version++;
    if (action === '') Object.assign(t, body);
    if (action === '/assign') {
      Object.assign(t, { assigneeId: body.assigneeId, assignmentStatus: 'PENDING_ACCEPTANCE' });
      if (body.reason) t.reassignReason = body.reason;
      t.assignmentVersion++;
    }
    if (action === '/respond') {
      if (body.action === 'ACCEPT') t.assignmentStatus = 'ACCEPTED';
      else Object.assign(t, { assigneeId: null, assignmentStatus: 'UNASSIGNED' });
      t.assignmentVersion++;
    }
    if (action === '/notes') {
      const note = {
        id: id(700 + (state.notes[t.id]?.length ?? 0)),
        taskId: t.id,
        authorId: me,
        text: body.text,
        occurredAt: timestamp,
        severity: body.severity,
      };
      state.notes[t.id] = [note, ...(state.notes[t.id] ?? [])];
      const summary = t.noteSummary ?? {
        total: 0,
        LOW: 0,
        MEDIUM: 0,
        HIGH: 0,
        CRITICAL: 0,
        UNRATED: 0,
      };
      t.noteSummary = {
        ...summary,
        total: summary.total + 1,
        [body.severity]: summary[body.severity] + 1,
      };
    }
    if (action === '/cancel') t.executionStatus = 'CANCELLED';
    if (action === '/complete' || action === '/correct') {
      t.executionStatus = 'COMPLETED';
      t.outcome = {
        summaryNote: body.summaryNote,
        uploadedDocIds: body.uploadedDocIds,
        completedBy: me,
        completedAt: timestamp,
        revision: (t.outcome?.revision ?? 0) + 1,
      };
    }
    return json(t);
  });
  await page.goto('/');
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Handovers', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Care handovers' })).toBeVisible();
}

const card = (page, title) => page.getByRole('article', { name: title, exact: true });
const dialog = (page, name) => page.getByRole('dialog', { name, exact: true });
const more = (page, title) => page.getByRole('button', { name: 'More actions for ' + title });
/** The items of an open handover menu, in order. */
const menuItems = (page) =>
  page.getByRole('menu', { name: 'Handover actions' }).getByRole('menuitem');

test('create: the panel validates beside the fields, sends the same request and closes', async ({
  page,
}) => {
  const state = newState('PRIMARY_ADMIN', []);
  await workspace(page, state);
  // A new circle's list says so and offers the first step.
  await expect(page.getByText('No handovers yet.')).toBeVisible();
  const create = page.getByRole('button', { name: 'New handover' });
  await create.click();
  const form = dialog(page, 'New handover');
  await expect(form).toBeVisible();
  await form.getByRole('radio', { name: 'Lab test' }).check();
  await form.getByLabel('Description').fill('Fasting from midnight.');
  await form.getByLabel('Assign to').selectOption(sunita);
  await form.getByText('Place (optional)').click();
  await form.getByLabel('Address', { exact: true }).fill('12 Fictional Road, Pune');
  await form.getByLabel('Paste a maps link (optional)').fill('http://maps.example/lab');
  await form
    .getByLabel('Checklist (one item per line)')
    .fill('Carry the prescription\n\n Take ID ');

  // Nothing is sent while a field is wrong; each problem is named at its field.
  await form.getByRole('button', { name: 'Create handover' }).click();
  await expect(form.getByRole('alert').first()).toContainText('Some details need attention');
  await expect(form.getByText('Give the handover a title.')).toBeVisible();
  await expect(form.getByText('Choose the date and time.')).toBeVisible();
  await expect(
    form.getByText('Add the name of the place to save its other details.'),
  ).toBeVisible();
  await expect(form.getByText('A maps link starts with https:// and has no spaces.')).toBeVisible();
  await expect(form.getByLabel('Paste a maps link (optional)')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  expect(state.writes).toEqual([]);

  await form.getByLabel('Title').fill('Fictional blood test');
  await form.getByLabel('Date', { exact: true }).fill(SOON);
  await form.getByLabel('Hour').selectOption('9');
  await form.getByLabel('Minutes').selectOption('30');
  await form.getByLabel('AM / PM').selectOption('AM');
  await form.getByLabel('Fictional facility').fill('Fictional City Lab');
  await form.getByLabel('Paste a maps link (optional)').fill('https://maps.example/lab');
  await form.getByRole('button', { name: 'Create handover' }).click();
  await expect(form).toHaveCount(0);
  await expect(create).toBeFocused();
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]).toMatchObject({
    method: 'POST',
    path: '/groups/' + groupId + '/tasks',
    ifMatch: null,
  });
  expect(state.writes[0].key).toBeTruthy();
  expect(state.writes[0].body).toEqual({
    type: 'LAB_TEST',
    title: 'Fictional blood test',
    scheduledAt: new Date(SOON + 'T09:30').toISOString(),
    requiresDocumentUpload: false,
    description: 'Fasting from midnight.',
    location: {
      facilityName: 'Fictional City Lab',
      address: '12 Fictional Road, Pune',
      mapUrl: 'https://maps.example/lab',
    },
    assigneeId: sunita,
    checklist: [{ label: 'Carry the prescription' }, { label: 'Take ID' }],
    prerequisiteDocIds: [],
  });
  // The new handover is in the list: type, assignee, place and checklist progress.
  const created = card(page, 'Fictional blood test');
  await expect(created).toContainText('Lab test');
  await expect(created).toContainText('Assigned to: Sunita Pawar');
  await expect(created).toContainText('Pending acceptance');
  await expect(created).toContainText('0 of 2 done');
  await expect(
    created.getByRole('link', { name: /^Open map for Fictional City Lab/ }),
  ).toHaveAttribute('href', 'https://maps.example/lab');
});

// The map is a page of its own in a closed-off frame; here a stand-in plays it. It shows the
// position it was told to show, and a press on it is the person moving the map.
const MAP_STAND_IN = `<!doctype html><title>Map</title><button type="button">nothing shown</button><script>
const tell = (type, more) => parent.postMessage({ ovi: 'place-frame', type, ...more }, '*');
const spot = document.querySelector('button');
addEventListener('message', (event) => {
  if (event.data && event.data.type === 'show')
    spot.textContent = event.data.latitude + ',' + event.data.longitude;
});
spot.addEventListener('click', () => tell('moved', { latitude: 18.6, longitude: 73.9 }));
tell('loaded');
tell('ready');
</script>`;

test('place: found by search or a pasted link, pinned on the map, saved with the handover', async ({
  page,
}) => {
  const state = newState('PRIMARY_ADMIN', []);
  state.places = { search: true, map: true };
  await page.route('**/place-frame', (route) =>
    route.fulfill({ contentType: 'text/html', body: MAP_STAND_IN }),
  );
  await workspace(page, state);
  await page.getByRole('button', { name: 'New handover' }).click();
  const form = dialog(page, 'New handover');
  await form.getByText('Place (optional)').click();
  // The field for a pasted link has made way for the picker, which takes a link too.
  await expect(form.getByLabel('Paste a maps link (optional)')).toHaveCount(0);
  await form.getByRole('button', { name: 'Find on map' }).click();
  const picker = dialog(page, 'Find the place');
  await expect(picker).toBeVisible();
  const use = picker.getByRole('button', { name: 'Use this place' });
  await expect(use).toBeDisabled();
  const map = picker.frameLocator('iframe').getByRole('button');
  await expect(map).toHaveText('nothing shown');

  // Typing searches; choosing a place fills its words and puts the pin where Google has it.
  const box = picker.getByLabel('Search for a place, or paste a map link');
  await box.fill('fictional lab');
  await picker.getByRole('button', { name: /Fictional City Lab/ }).click();
  await expect(picker.getByText('Pin where Google Maps has the place')).toBeVisible();
  await expect(picker.getByLabel('Fictional facility')).toHaveValue('Fictional City Lab');
  await expect(picker.getByLabel('Address', { exact: true })).toHaveValue(
    '12 Fictional Road, Pune',
  );
  await expect(map).toHaveText('18.52043,73.85674');
  await expect(box).toHaveValue('');
  // One search and the choice that ends it share a token; nothing else was asked.
  expect(state.searches.map((s) => s.kind)).toEqual(['suggestions', 'details']);
  expect(state.searches[0].body.query).toBe('fictional lab');
  expect(state.searches[0].body.sessionToken).toMatch(/^[0-9a-f-]{36}$/);
  expect(state.searches[1].body).toEqual({
    placeId: 'ChIJfictional1',
    sessionToken: state.searches[0].body.sessionToken,
  });

  // Moving the map makes the pin the person's own; the place stays the same place.
  await map.click();
  await expect(picker.getByText('Pin placed by you')).toBeVisible();
  await use.click();
  await expect(picker).toHaveCount(0);
  await expect(form.getByText('Pin placed by you. The card gives directions to it.')).toBeVisible();
  await expect(form.getByLabel('Fictional facility')).toHaveValue('Fictional City Lab');
  // Searching saved nothing, and said nothing of the kind.
  await expect(page.getByText('Changes saved successfully.')).toHaveCount(0);
  expect(state.writes).toEqual([]);

  // Back in the picker, which opens on the pin: a pasted link moves the pin to its place. The
  // link names that place, so its name replaces the words of the suggestion chosen before.
  await form.getByRole('button', { name: 'Change the place or its pin' }).click();
  await expect(map).toHaveText('18.6,73.9');
  await box.fill('https://maps.app.goo.gl/Fictional123');
  await expect(picker.getByText('Pin placed from the link.')).toBeVisible();
  await expect(map).toHaveText('18.5335,73.877');
  await expect(picker.getByLabel('Fictional facility')).toHaveValue('Fictional Clinic');
  await expect(picker.getByLabel('Address', { exact: true })).toHaveValue('');
  expect(state.searches.at(-1)).toEqual({
    kind: 'link',
    body: { url: 'https://maps.app.goo.gl/Fictional123' },
  });
  await use.click();

  await form.getByLabel('Title').fill('Fictional blood test');
  await form.getByLabel('Date', { exact: true }).fill(SOON);
  await form.getByLabel('Hour').selectOption('9');
  await form.getByLabel('Minutes').selectOption('30');
  await form.getByLabel('AM / PM').selectOption('AM');
  await form.getByRole('button', { name: 'Create handover' }).click();
  await expect(form).toHaveCount(0);
  expect(state.writes).toHaveLength(1);
  // A pin from a link is the person's own: neither the place id nor the address of the
  // earlier choice is sent with it.
  expect(state.writes[0].body.location).toEqual({
    facilityName: 'Fictional Clinic',
    pin: { latitude: 18.5335, longitude: 73.877, source: 'PERSON' },
  });
});

test('place: a pin alone needs the place’s name, and removing the pin sends none', async ({
  page,
}) => {
  const state = newState('PRIMARY_ADMIN', [
    task(1, 'Fictional review', {
      location: {
        facilityName: 'Fictional City Lab',
        placeId: 'ChIJfictional1',
        pin: { latitude: 18.52043, longitude: 73.85674, source: 'GOOGLE', setAt: timestamp },
      },
    }),
  ]);
  // Search alone: without the browser key there is no map, and the picker works without one.
  state.places = { search: true, map: false };
  await workspace(page, state);
  await more(page, 'Fictional review').click();
  await menuItems(page).filter({ hasText: 'Edit' }).click();
  const form = dialog(page, 'Edit handover');
  await expect(
    form.getByText('Pin where Google Maps has the place. The card gives directions to it.'),
  ).toBeVisible();
  await form.getByRole('button', { name: 'Change the place or its pin' }).click();
  const picker = dialog(page, 'Find the place');
  await expect(picker.locator('iframe')).toHaveCount(0);
  // Closing the picker untouched asks nothing and changes nothing.
  await picker.getByRole('button', { name: 'Back' }).click();
  await expect(picker).toHaveCount(0);

  await form.getByLabel('Fictional facility').fill('');
  await form.getByRole('button', { name: 'Save handover' }).click();
  await expect(
    form.getByText('Add the name of the place to save its other details.'),
  ).toBeVisible();
  expect(state.writes).toEqual([]);
  await form.getByLabel('Fictional facility').fill('Fictional City Lab');
  await form.getByRole('button', { name: 'Remove pin' }).click();
  await expect(form.getByRole('button', { name: 'Find on map' })).toBeVisible();
  await form.getByRole('button', { name: 'Save handover' }).click();
  await expect(form).toHaveCount(0);
  expect(state.writes[0].body.location).toEqual({ facilityName: 'Fictional City Lab' });
});

test('saved places: listed first in the picker, and a new place joins the list with a tick', async ({
  page,
}) => {
  const state = newState('PRIMARY_ADMIN', []);
  state.places = { search: true, map: false };
  state.saved = [
    {
      id: id(701),
      groupId,
      version: 2,
      name: 'Fictional Home Clinic',
      address: '4 Fictional Lane, Pune',
      pin: { latitude: 18.51, longitude: 73.84, source: 'PERSON', setAt: timestamp },
    },
    { id: id(702), groupId, version: 1, name: 'Fictional Pharmacy' },
  ];
  await workspace(page, state);
  await page.getByRole('button', { name: 'New handover' }).click();
  const form = dialog(page, 'New handover');
  await form.getByText('Place (optional)').click();
  await form.getByRole('button', { name: 'Find on map' }).click();
  const picker = dialog(page, 'Find the place');
  // Before anything is typed the circle's own places are offered.
  const saved = picker.getByRole('list', { name: 'Saved places' });
  await expect(saved.getByRole('button')).toHaveText([
    /Fictional Home Clinic/,
    /Fictional Pharmacy/,
  ]);
  // Typing narrows them, beside what Google suggests.
  const box = picker.getByLabel('Search for a place, or paste a map link');
  await box.fill('home');
  await expect(saved.getByRole('button')).toHaveText([/Fictional Home Clinic/]);
  await expect(picker.getByRole('list', { name: 'Places found' })).toBeVisible();
  // A saved place is copied in with its pin; nothing is asked of Google for it.
  await saved.getByRole('button', { name: /Fictional Home Clinic/ }).click();
  await expect(picker.getByText('Pin placed by you')).toBeVisible();
  await expect(picker.getByLabel('Fictional facility')).toHaveValue('Fictional Home Clinic');
  await expect(picker.getByLabel('Address', { exact: true })).toHaveValue('4 Fictional Lane, Pune');
  expect(state.searches.map((s) => s.kind)).toEqual(['suggestions']);
  // It is on the list already, so there is nothing to tick.
  await expect(picker.getByLabel('Save this place for the circle')).toHaveCount(0);
  await expect(
    picker.getByText('This place’s name is in the circle’s saved places.'),
  ).toBeVisible();

  // Another place: the tick is offered, off until the person sets it.
  await box.fill('fictional lab');
  await picker
    .getByRole('list', { name: 'Places found' })
    .getByRole('button', { name: /Fictional City Lab/ })
    .click();
  const tick = picker.getByLabel('Save this place for the circle');
  await expect(tick).not.toBeChecked();
  await tick.check();
  await picker.getByRole('button', { name: 'Use this place' }).click();
  await expect(picker).toHaveCount(0);
  await expect(form.getByLabel('Fictional facility')).toHaveValue('Fictional City Lab');
  expect(state.savedWrites).toHaveLength(1);
  expect(state.savedWrites[0].key).toBeTruthy();
  expect(state.savedWrites[0].body).toEqual({
    name: 'Fictional City Lab',
    address: '12 Fictional Road, Pune',
    placeId: 'ChIJfictional1',
    pin: { latitude: 18.52043, longitude: 73.85674, source: 'GOOGLE' },
  });
  // The handover itself is not sent by that.
  expect(state.writes).toEqual([]);
});

test('a form with input asks before closing; an untouched one closes at once', async ({ page }) => {
  const state = newState('PRIMARY_ADMIN', [task(11, 'Fictional clinic visit')]);
  await workspace(page, state);
  const create = page.getByRole('button', { name: 'New handover' });
  await create.click();
  await page.keyboard.press('Escape');
  await expect(dialog(page, 'New handover')).toHaveCount(0);
  await expect(create).toBeFocused();

  await create.click();
  const form = dialog(page, 'New handover');
  await form.getByLabel('Title').fill('Half-typed');
  await page.keyboard.press('Escape');
  const question = dialog(page, 'Discard changes?');
  await expect(question.getByRole('button', { name: 'Keep editing' })).toBeFocused();
  await question.getByRole('button', { name: 'Keep editing' }).click();
  await expect(form.getByLabel('Title')).toHaveValue('Half-typed');
  await form.getByRole('button', { name: 'Cancel' }).click();
  await dialog(page, 'Discard changes?').getByRole('button', { name: 'Discard changes' }).click();
  await expect(form).toHaveCount(0);
  expect(state.writes).toEqual([]);
});

test('edit: the panel opens filled in and saves with the handover’s version', async ({ page }) => {
  const state = newState('PRIMARY_ADMIN', [
    task(11, 'Fictional clinic visit', {
      version: 4,
      description: 'Bring the last report.',
      location: { facilityName: 'Fictional Clinic', doctorName: 'Dr Fictional' },
      requiresDocumentUpload: true,
    }),
  ]);
  await workspace(page, state);
  await more(page, 'Fictional clinic visit').click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const form = dialog(page, 'Edit handover');
  await expect(form.getByRole('radio', { name: 'Appointment' })).toBeChecked();
  await expect(form.getByLabel('Title')).toHaveValue('Fictional clinic visit');
  await expect(form.getByLabel('Fictional facility')).toHaveValue('Fictional Clinic');
  await expect(form.getByLabel('Fictional clinician')).toHaveValue('Dr Fictional');
  // Who holds it and the checklist are not edited here.
  await expect(form.getByLabel('Assign to')).toHaveCount(0);
  await expect(form.getByLabel('Checklist (one item per line)')).toHaveCount(0);
  await form.getByLabel('Title').fill('Fictional clinic review');
  await form.getByRole('button', { name: 'Save handover' }).click();
  await expect(form).toHaveCount(0);
  expect(state.writes[0]).toMatchObject({
    method: 'PATCH',
    path: '/tasks/' + id(11),
    ifMatch: '"4"',
  });
  expect(state.writes[0].body).toMatchObject({
    type: 'APPOINTMENT',
    title: 'Fictional clinic review',
    description: 'Bring the last report.',
    requiresDocumentUpload: true,
    location: { facilityName: 'Fictional Clinic', doctorName: 'Dr Fictional' },
  });
  expect(state.writes[0].body).not.toHaveProperty('assigneeId');
  expect(state.writes[0].body).not.toHaveProperty('checklist');
  await expect(card(page, 'Fictional clinic review')).toBeVisible();
});

test('a handover is planned for today or later, and the whole date fits its box', async ({
  page,
}) => {
  const state = newState('PRIMARY_ADMIN', [task(11, 'Fictional clinic visit', { version: 4 })]);
  await workspace(page, state);
  await page.getByRole('button', { name: 'New handover' }).click();
  const form = dialog(page, 'New handover');
  const date = form.getByLabel('Date', { exact: true });
  // The calendar starts today and stops at a sensible year.
  await expect(date).toHaveAttribute('min', dayFromToday(0));
  await expect(date).toHaveAttribute('max', Number(dayFromToday(0).slice(0, 4)) + 10 + '-12-31');
  // The date has the row to itself, so "dd-mm-yyyy" is not cut short; the time is under it.
  // (Measured in one step, so a panel that is still sliding in cannot skew it.)
  const fits = await form
    .getByRole('group', { name: 'Scheduled time (your device timezone)' })
    .evaluate((row) => {
      const box = row.querySelector('input[type="date"]').getBoundingClientRect(),
        hour = row.querySelector('select').getBoundingClientRect();
      return {
        wide: box.width > row.getBoundingClientRect().width * 0.8,
        timeBelow: hour.top >= box.bottom,
        roomForDate: box.width >= 168,
      };
    });
  expect(fits).toEqual({ wide: true, timeBelow: true, roomForDate: true });

  await form.getByLabel('Title').fill('Fictional errand');
  await date.fill(dayFromToday(-1));
  await form.getByRole('button', { name: 'Create handover' }).click();
  await expect(form.getByText('Choose today or a later date.')).toBeVisible();
  await date.fill('20226-01-01');
  await date.fill(String(Number(dayFromToday(0).slice(0, 4)) + 11) + '-01-01');
  await form.getByRole('button', { name: 'Create handover' }).click();
  await expect(form.getByText('Check the year: that date is too far away.')).toBeVisible();
  expect(state.writes).toEqual([]);
  await date.fill(SOON);
  await form.getByRole('button', { name: 'Create handover' }).click();
  await expect(form).toHaveCount(0);
  expect(state.writes).toHaveLength(1);

  // A handover whose time has passed can still be corrected, but not moved to another past time.
  await more(page, 'Fictional clinic visit').click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const edit = dialog(page, 'Edit handover');
  await edit.getByLabel('Minutes').selectOption({ index: 1 });
  await edit.getByRole('button', { name: 'Save handover' }).click();
  await expect(edit.getByText('Choose today or a later date.')).toBeVisible();
  expect(state.writes).toHaveLength(1);
});

test('assignee: Accept is the main action, then Complete; the rest is in the menu', async ({
  page,
}) => {
  const state = newState('CAREGIVER', [
    task(11, 'Fictional clinic visit', {
      ...mine('PENDING_ACCEPTANCE'),
      assignmentVersion: 3,
      version: 5,
    }),
    task(12, 'Someone else’s errand', {
      assigneeId: sunita,
      assignmentStatus: 'ACCEPTED',
      type: 'ERRAND',
    }),
  ]);
  await workspace(page, state);
  // A caregiver cannot create handovers and has nothing to do on someone else's.
  await expect(page.getByRole('button', { name: 'New handover' })).toHaveCount(0);
  await expect(more(page, 'Someone else’s errand')).toHaveCount(0);
  await expect(card(page, 'Someone else’s errand').getByRole('button')).toHaveText([
    'View details',
  ]);

  const visit = card(page, 'Fictional clinic visit');
  // Keyboard: the menu opens with the arrow key, Escape returns to its button.
  await more(page, 'Fictional clinic visit').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Decline' })).toBeFocused();
  await expect(menuItems(page)).toHaveText(['Decline']);
  await page.keyboard.press('Escape');
  await expect(more(page, 'Fictional clinic visit')).toBeFocused();

  await visit.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0]).toMatchObject({
    method: 'POST',
    path: '/tasks/' + id(11) + '/respond',
    ifMatch: '"5"',
    body: { assignmentVersion: 3, action: 'ACCEPT' },
  });
  await expect(visit.getByRole('button', { name: 'Complete', exact: true })).toBeVisible();
  await expect(visit.getByRole('button', { name: 'Accept', exact: true })).toHaveCount(0);
  await more(page, 'Fictional clinic visit').click();
  await expect(menuItems(page)).toHaveText(['Add note', 'Decline']);

  // Declining asks for a reason.
  await page.getByRole('menuitem', { name: 'Decline' }).click();
  const decline = dialog(page, 'Decline handover');
  await decline.getByLabel('Reason').fill('Fictional schedule clash.');
  await decline.getByRole('button', { name: 'Confirm decline' }).click();
  await expect(decline).toHaveCount(0);
  expect(state.writes[1]).toMatchObject({
    path: '/tasks/' + id(11) + '/respond',
    body: { assignmentVersion: 4, action: 'DECLINE', declineReason: 'Fictional schedule clash.' },
  });
});

test('admin: assign an unassigned handover, then reassign it with a reason', async ({ page }) => {
  const state = newState('PRIMARY_ADMIN', [task(11, 'Fictional clinic visit')]);
  await workspace(page, state);
  const visit = card(page, 'Fictional clinic visit');
  await more(page, 'Fictional clinic visit').click();
  await expect(menuItems(page)).toHaveText(['Edit', 'Cancel task']);
  await page.keyboard.press('Escape');

  await visit.getByRole('button', { name: 'Assign', exact: true }).click();
  const assign = dialog(page, 'Assign handover');
  // The care recipient is never offered as an assignee.
  await expect(assign.getByLabel('Assignee').getByRole('option')).toHaveText([
    'Select a member',
    'QA user',
    'Asha Kulkarni',
    'Sunita Pawar',
  ]);
  await expect(assign.getByLabel('Reason for reassigning')).toHaveCount(0);
  await assign.getByLabel('Assignee').selectOption(sunita);
  await assign.getByRole('button', { name: 'Confirm assignment' }).click();
  await expect(assign).toHaveCount(0);
  expect(state.writes[0]).toMatchObject({
    method: 'PATCH',
    path: '/tasks/' + id(11) + '/assign',
    ifMatch: '"1"',
  });
  expect(state.writes[0].body).toEqual({ assigneeId: sunita });
  await expect(visit).toContainText('Assigned to: Sunita Pawar');

  // Once someone holds it, assigning is no longer the main action: it is "Reassign" in the menu.
  await expect(visit.getByRole('button', { name: 'Assign', exact: true })).toHaveCount(0);
  await more(page, 'Fictional clinic visit').click();
  await expect(menuItems(page)).toHaveText(['Reassign', 'Edit', 'Cancel task']);
  await page.getByRole('menuitem', { name: 'Reassign' }).click();
  const reassign = dialog(page, 'Reassign handover');
  await expect(reassign).toContainText('now with Sunita Pawar');
  await expect(reassign.getByLabel('Assignee').getByRole('option')).toHaveText([
    'Select a member',
    'QA user',
    'Asha Kulkarni',
  ]);
  await reassign.getByLabel('Assignee').selectOption(asha);
  await reassign.getByLabel('Reason for reassigning').fill('Fictional carer is away.');
  await reassign.getByRole('button', { name: 'Confirm reassignment' }).click();
  await expect(reassign).toHaveCount(0);
  expect(state.writes[1].body).toEqual({ assigneeId: asha, reason: 'Fictional carer is away.' });
});

test('a refused action explains itself inside the dialog and keeps what was typed', async ({
  page,
}) => {
  const state = newState('PRIMARY_ADMIN', [task(11, 'Fictional clinic visit')]);
  await workspace(page, state);
  await more(page, 'Fictional clinic visit').click();
  await page.getByRole('menuitem', { name: 'Cancel task' }).click();
  const cancel = dialog(page, 'Cancel handover');
  await expect(cancel).toContainText('A cancelled handover cannot be reopened.');
  await cancel.getByLabel('Reason').fill('Fictional visit no longer needed.');
  state.refuseNext = { status: 409, code: 'VERSION_CONFLICT' };
  await cancel.getByRole('button', { name: 'Confirm cancel' }).click();
  await expect(cancel.getByRole('alert')).toContainText('Action not accepted: VERSION CONFLICT');
  await expect(cancel.getByLabel('Reason')).toHaveValue('Fictional visit no longer needed.');
  // The message is in the dialog, not in a toast underneath it.
  await expect(page.locator('.toast').filter({ hasText: 'Action not accepted' })).toHaveCount(0);

  // The next attempt clears the message and goes through.
  await cancel.getByRole('button', { name: 'Confirm cancel' }).click();
  await expect(cancel).toHaveCount(0);
  expect(state.writes).toHaveLength(2);
  expect(state.writes[1].body).toEqual({ reason: 'Fictional visit no longer needed.' });
  expect(state.writes[1].key).not.toBe(state.writes[0].key);
  await expect(card(page, 'Fictional clinic visit')).toContainText('Cancelled');
  // A cancelled handover offers nothing more.
  await expect(more(page, 'Fictional clinic visit')).toHaveCount(0);
});

test('a note is added from the menu and read in the details panel', async ({ page }) => {
  const state = newState('CAREGIVER', [
    task(11, 'Fictional clinic visit', {
      ...mine('ACCEPTED'),
      assignmentVersion: 2,
      description: 'Bring the last report.',
      location: { facilityName: 'Fictional Clinic', address: '4 Fictional Lane, Pune' },
      checklist: [
        { id: id(51), label: 'Collect the file', isDone: true, modifiedAt: timestamp },
        { id: id(52), label: 'Pay the bill', isDone: false, modifiedAt: timestamp },
      ],
    }),
  ]);
  await workspace(page, state);
  const visit = card(page, 'Fictional clinic visit');
  await expect(visit).toContainText('1 of 2 done');
  await more(page, 'Fictional clinic visit').click();
  await page.getByRole('menuitem', { name: 'Add note' }).click();
  const note = dialog(page, 'Add a note');
  await note.getByLabel('Severity').selectOption('HIGH');
  await note.getByLabel('Note').fill('Fictional doctor asked for a follow-up.');
  await note.getByRole('button', { name: 'Confirm note' }).click();
  await expect(note).toHaveCount(0);
  expect(state.writes[0]).toMatchObject({
    method: 'POST',
    path: '/tasks/' + id(11) + '/notes',
    body: {
      assignmentVersion: 2,
      text: 'Fictional doctor asked for a follow-up.',
      severity: 'HIGH',
    },
  });
  await expect(visit.getByText('1 note', { exact: true })).toBeVisible();
  await expect(visit.getByText('1 High')).toBeVisible();

  const open = visit.getByRole('button', { name: 'View details of Fictional clinic visit' });
  await open.click();
  const details = dialog(page, 'Handover details');
  await expect(details.getByRole('heading', { name: 'Fictional clinic visit' })).toBeVisible();
  await expect(details).toContainText('Bring the last report.');
  await expect(details).toContainText('Assigned to');
  await expect(details.getByRole('heading', { name: 'Checklist · 1 of 2 done' })).toBeVisible();
  await expect(details.getByRole('listitem').filter({ hasText: 'Collect the file' })).toContainText(
    '(done)',
  );
  await expect(details.getByRole('listitem').filter({ hasText: 'Pay the bill' })).toContainText(
    '(not done)',
  );
  // The details are for reading: nothing in the panel can be ticked.
  await expect(details.getByRole('checkbox')).toHaveCount(0);
  await expect(details.getByRole('heading', { name: 'Notes · 1' })).toBeVisible();
  await expect(details).toContainText('Fictional doctor asked for a follow-up.');
  await expect(details).toContainText('QA user');
  await expect(
    details.getByRole('link', { name: /^Directions to Fictional Clinic/ }),
  ).toBeVisible();
  await details.getByRole('button', { name: 'Done' }).click();
  await expect(details).toHaveCount(0);
  await expect(open).toBeFocused();
});

test('an admin corrects the outcome of a completed handover', async ({ page }) => {
  const state = newState('PRIMARY_ADMIN', [
    task(11, 'Fictional clinic visit', {
      assigneeId: sunita,
      assignmentStatus: 'ACCEPTED',
      executionStatus: 'COMPLETED',
      assignmentVersion: 2,
      version: 6,
      outcome: {
        summaryNote: 'Fictional visit went well.',
        uploadedDocIds: [],
        completedBy: sunita,
        completedAt: timestamp,
        revision: 1,
      },
    }),
  ]);
  await workspace(page, state);
  await more(page, 'Fictional clinic visit').click();
  await expect(menuItems(page)).toHaveText(['Correct outcome']);
  await page.getByRole('menuitem', { name: 'Correct outcome' }).click();
  const correct = dialog(page, 'Correct outcome');
  await expect(correct.getByLabel('Outcome summary')).toHaveValue('Fictional visit went well.');
  // Evidence is uploaded when completing, not when correcting.
  await expect(correct.getByRole('button', { name: 'Upload completion evidence' })).toHaveCount(0);
  await correct
    .getByLabel('Outcome summary')
    .fill('Fictional visit went well; next review in March.');
  await correct.getByLabel('Correction reason').fill('Fictional follow-up date was missing.');
  await correct.getByRole('button', { name: 'Confirm correction' }).click();
  await expect(correct).toHaveCount(0);
  expect(state.writes[0]).toMatchObject({
    method: 'POST',
    path: '/tasks/' + id(11) + '/correct',
    ifMatch: '"6"',
  });
  expect(state.writes[0].body).toEqual({
    assignmentVersion: 2,
    summaryNote: 'Fictional visit went well; next review in March.',
    uploadedDocIds: [],
    reason: 'Fictional follow-up date was missing.',
  });
});

test('what is typed in a dialog survives a refresh of the list, even a reassignment', async ({
  page,
}) => {
  test.setTimeout(45000);
  const state = newState('CAREGIVER', [
    task(11, 'Fictional clinic visit', { ...mine('ACCEPTED'), assignmentVersion: 2, version: 3 }),
  ]);
  await workspace(page, state);
  await more(page, 'Fictional clinic visit').click();
  await page.getByRole('menuitem', { name: 'Add note' }).click();
  const note = dialog(page, 'Add a note');
  await note.getByLabel('Note').fill('Typed before the list refreshed.');
  // Someone else changes the handover; the next sync check reloads the list with the new copy.
  const before = state.listQueries.length;
  Object.assign(state.tasks[0], { version: 8, assignmentVersion: 5 });
  state.revision = '22222222-2222-4222-8222-222222222222';
  await expect.poll(() => state.listQueries.length, { timeout: 20000 }).toBeGreaterThan(before);
  await expect(card(page, 'Fictional clinic visit')).toBeAttached();
  await expect(note.getByLabel('Note')).toHaveValue('Typed before the list refreshed.');
  await note.getByRole('button', { name: 'Confirm note' }).click();
  await expect(note).toHaveCount(0);
  // The note goes out against the handover as it is now, not as it was when the dialog opened.
  expect(state.writes[0]).toMatchObject({ ifMatch: '"8"', body: { assignmentVersion: 5 } });
});

test('identity confirmation opens above an open form and the save then goes through', async ({
  page,
}) => {
  const state = newState('PRIMARY_ADMIN', []);
  await workspace(page, state);
  await page.getByRole('button', { name: 'New handover' }).click();
  const form = dialog(page, 'New handover');
  await form.getByLabel('Title').fill('Fictional errand');
  await form.getByLabel('Date', { exact: true }).fill(SOON);
  state.refuseNext = { status: 403, code: 'MFA_REQUIRED' };
  await form.getByRole('button', { name: 'Create handover' }).click();
  const confirm = dialog(page, 'Confirm your identity');
  await expect(confirm).toBeVisible();
  // The form is still there underneath, untouched.
  await expect(form.getByLabel('Title')).toHaveValue('Fictional errand');
  await confirm.getByLabel('Authenticator code').fill('123456');
  await confirm.getByLabel('Authenticator code').press('Enter');
  await expect(confirm).toHaveCount(0);
  await expect(form).toHaveCount(0);
  expect(state.stepUps).toEqual([{ code: '123456' }]);
  // The same request was sent again with the same key: one handover, not two.
  expect(state.writes).toHaveLength(2);
  expect(state.writes[1].key).toBe(state.writes[0].key);
  await expect(card(page, 'Fictional errand')).toBeVisible();
});

test('lists say whether nothing exists, nothing matches, or loading failed', async ({ page }) => {
  const state = newState('CAREGIVER', []);
  await workspace(page, state);
  await expect(page.getByText('No handovers are shared with you yet.')).toBeVisible();
  // A filter that matches nothing says so and offers the way back.
  state.tasks = [task(11, 'Fictional clinic visit', mine('ACCEPTED'))];
  await openFilters(page);
  await page.getByLabel('Type').selectOption('ERRAND');
  await expect(page.getByText('No handovers match these filters.')).toBeVisible();
  await closeFilters(page);
  await page.getByRole('button', { name: 'Show all handovers' }).click();
  await expect(card(page, 'Fictional clinic visit')).toBeVisible();
  await openFilters(page);
  await expect(page.getByLabel('Type')).toHaveValue('');
  // A failed load is not presented as an empty list.
  state.listFails = true;
  await page.getByLabel('Type').selectOption('LAB_TEST');
  await closeFilters(page);
  await expect(page.getByText('Handovers could not be loaded.')).toBeVisible();
  await expect(page.getByText('No handovers match these filters.')).toHaveCount(0);
  state.listFails = false;
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByText('No handovers match these filters.')).toBeVisible();
});

test('filters: on the page on a wide screen, in a sheet on a phone', async ({ page }) => {
  const state = newState('PRIMARY_ADMIN', [
    task(11, 'Fictional clinic visit'),
    task(12, 'Fictional finished errand', { executionStatus: 'COMPLETED' }),
  ]);
  await workspace(page, state);
  const toggle = page.getByRole('button', { name: /^Filters/ });
  const sheet = page.getByRole('dialog', { name: 'Filter handovers' });
  await page.setViewportSize({ width: 1100, height: 800 });
  await expect(toggle).toHaveCount(0);
  await expect(page.getByLabel('Sort by')).toBeVisible();

  // On a phone the list starts under the heading: the filters are one button.
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(page.getByLabel('Sort by')).toHaveCount(0);
  await expect(toggle).toHaveText('Filters');
  await expect(toggle).toHaveAttribute('aria-haspopup', 'dialog');
  await toggle.click();
  await expect(sheet).toBeVisible();
  const controls = sheet.getByRole('group', { name: 'Filter and sort handovers' });
  // The list behind follows each choice at once; nothing waits for the sheet to close.
  await controls.getByLabel('Status').selectOption('COMPLETED');
  await expect(card(page, 'Fictional clinic visit')).toHaveCount(0);
  await expect(card(page, 'Fictional finished errand')).toBeVisible();
  await controls.getByLabel('Overdue only').check();
  await expect(page.getByText('No handovers match these filters.')).toBeVisible();
  // Closed, the button says how many filters are on, and has the focus again.
  await sheet.getByRole('button', { name: 'Show results' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(toggle).toHaveText('Filters (2)');
  await expect(toggle).toBeFocused();
  expect(
    await page.evaluate(() => globalThis.document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);

  // The choices are still there when it is opened again; Escape closes it like any dialog.
  await toggle.click();
  await expect(controls.getByLabel('Status')).toHaveValue('COMPLETED');
  await controls.getByRole('button', { name: 'Clear filters' }).click();
  await expect(card(page, 'Fictional clinic visit')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(toggle).toHaveText('Filters');

  // Turned to a wide screen with the sheet open, the filters are on the page and nothing is
  // left covering it.
  await toggle.click();
  await expect(sheet).toBeVisible();
  await page.setViewportSize({ width: 1100, height: 800 });
  await expect(sheet).toHaveCount(0);
  await expect(page.getByLabel('Sort by')).toBeVisible();
  await card(page, 'Fictional clinic visit')
    .getByRole('button', { name: 'View details of Fictional clinic visit' })
    .click();
  await expect(dialog(page, 'Handover details')).toBeVisible();
});

for (const [device, userAgent, directions] of [
  [
    'Android',
    ANDROID,
    'https://www.google.com/maps/dir/?api=1&destination=Fictional%20Clinic%2C%204%20Fictional%20Lane%2C%20Pune',
  ],
  [
    'iPhone',
    IPHONE,
    'https://maps.apple.com/?daddr=Fictional%20Clinic%2C%204%20Fictional%20Lane%2C%20Pune',
  ],
])
  test.describe(device, () => {
    test.use({ userAgent });
    test('a place opens the pasted link as pasted, otherwise directions in this device’s maps', async ({
      page,
    }) => {
      const state = newState('CAREGIVER', [
        task(11, 'Visit with a pasted link', {
          ...mine('ACCEPTED'),
          location: {
            facilityName: 'Fictional Clinic',
            address: '4 Fictional Lane, Pune',
            mapUrl: 'https://maps.app.goo.gl/Fictional123',
          },
        }),
        task(12, 'Visit without a link', {
          ...mine('ACCEPTED'),
          location: { facilityName: 'Fictional Clinic', address: '4 Fictional Lane, Pune' },
        }),
        task(13, 'Errand with no place', mine('ACCEPTED')),
      ]);
      await workspace(page, state);
      const pasted = card(page, 'Visit with a pasted link').getByRole('link');
      await expect(pasted).toHaveText('Open map');
      await expect(pasted).toHaveAttribute('href', 'https://maps.app.goo.gl/Fictional123');
      const link = card(page, 'Visit without a link').getByRole('link');
      await expect(link).toHaveText('Directions');
      await expect(link).toHaveAttribute('href', directions);
      // A new tab or the maps app; the app's address is not handed over.
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      await expect(card(page, 'Errand with no place').getByRole('link')).toHaveCount(0);
    });
  });
