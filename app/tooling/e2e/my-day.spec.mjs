import { expect, test } from '@playwright/test';

// The simple view of a care recipient (UI/UX step 28): three pages with plain names, "My day" in
// place of Today, and "Show the full app". Every API call is mocked; the mock keeps the records in
// memory and applies a dose record.
function error(route, status, code) {
  return route.fulfill({
    status,
    json: { error: { code, message: code, details: {}, requestId: 'synthetic-qa' } },
  });
}
const id = (n) => String(n).padStart(24, '0');
const me = id(1),
  groupId = id(2),
  meera = id(11),
  zone = 'Asia/Kolkata';
const token =
  'test.' +
  Buffer.from(
    JSON.stringify({ sub: me, sid: me, exp: Math.floor(Date.now() / 1000) + 900 }),
  ).toString('base64url') +
  '.test';
/** A time on the care circle's clock, a number of days from its today. */
function circleTime(days, clock) {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(
    new Date(Date.now() + days * 86400000),
  );
  return new Date(day + 'T' + clock + ':00+05:30').toISOString();
}
/** "Sunday, 27 December" on the care circle's clock, put together the way the page does. */
function circleDate() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).formatToParts(new Date());
  const part = (type) => parts.find((p) => p.type === type).value;
  return part('weekday') + ', ' + part('day') + ' ' + part('month');
}
const task = (n, title, scheduledAt, patch = {}) => ({
  id: id(100 + n),
  groupId,
  version: 1,
  assignmentVersion: 1,
  scheduleVersion: 1,
  createdBy: me,
  type: 'APPOINTMENT',
  title,
  scheduledAt,
  assigneeId: meera,
  assignmentStatus: 'ACCEPTED',
  executionStatus: 'NOT_STARTED',
  isOverdue: false,
  requiresDocumentUpload: false,
  prerequisiteDocIds: [],
  checklist: [],
  updatedAt: new Date().toISOString(),
  ...patch,
});
const dose = (n, name, clock, status = 'SCHEDULED') => ({
  id: id(200 + n),
  groupId,
  medicationId: id(300 + n),
  version: 1,
  scheduleVersion: 1,
  doseType: 'SCHEDULED',
  scheduledAt: circleTime(0, clock),
  status,
  reminderState: 'PENDING',
  medicationName: name,
  dosage: '1 tablet',
  instructions: 'With water',
});
const member = (userId, name, role) => ({ userId, name, role, version: 1 });

/** A care recipient's circle with something of every kind on My day. */
const busyDay = (over = {}) => ({
  role: 'CARE_RECIPIENT',
  contacts: [
    {
      id: id(41),
      name: 'Asha',
      category: 'FAMILY',
      phone: '+919876543210',
      priority: 1,
      notes: 'Daughter',
    },
    { id: id(42), name: 'Public ambulance', category: 'AMBULANCE', phone: '108', priority: 2 },
    { id: id(43), name: 'Dr Rao', category: 'DOCTOR', phone: '+912026123456', priority: 3 },
  ],
  members: [
    member(me, 'Sunita Shinde', 'CARE_RECIPIENT'),
    member(id(13), 'QA admin', 'PRIMARY_ADMIN'),
    member(meera, 'Fictional carer', 'CAREGIVER'),
    member(id(12), 'Fictional relative', 'FAMILY_MEMBER'),
  ],
  tasks: [
    task(1, 'Fictional physiotherapy', circleTime(-1, '17:00'), { isOverdue: true }),
    task(2, 'Fictional pharmacy run', circleTime(1, '18:00'), {
      assigneeId: me,
      assignmentStatus: 'PENDING_ACCEPTANCE',
    }),
    task(3, 'Fictional clinic visit', circleTime(1, '10:00'), {
      assigneeId: null,
      assignmentStatus: 'UNASSIGNED',
    }),
    task(4, 'Fictional lab test', circleTime(2, '09:00')),
  ],
  doses: [
    dose(1, 'Fictional tablet A', '00:01', 'MISSED'),
    dose(2, 'Fictional tablet B', '00:02', 'TAKEN'),
    dose(3, 'Fictional tablet C', '23:57'),
    dose(4, 'Fictional syrup', '23:58'),
    dose(5, 'Fictional drops', '23:59'),
  ],
  documents: 12,
  requests: 2,
  writes: [],
  ...over,
});
const quietDay = (over = {}) =>
  busyDay({ tasks: [], doses: [], documents: 1, requests: 0, ...over });

async function mock(page, state) {
  const group = () => ({
    id: groupId,
    version: 1,
    membershipVersion: 1,
    name: 'Synthetic QA circle',
    timezone: zone,
    recipient: { name: 'Fictional recipient' },
    emergencyContacts: state.contacts,
    role: state.role,
    updatedAt: new Date().toISOString(),
  });
  const json = (route, body) => route.fulfill({ json: body });
  await page.route('**/api/v2/**', async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname.replace('/api/v2', ''),
      method = request.method();
    if (path === '/auth/refresh') return error(route, 401, 'SESSION_REVOKED');
    if (path === '/auth/login')
      return json(route, {
        accessToken: token,
        expiresIn: 900,
        user: { id: me, name: 'Sunita Shinde', timezone: zone, mfaEnabled: true },
      });
    if (path === '/groups' && method === 'GET')
      return json(route, { items: [group()], nextCursor: null });
    if (path === '/groups/' + groupId + '/snapshot')
      return json(route, {
        snapshotId: '11111111-1111-4111-8111-111111111111',
        serverTime: new Date().toISOString(),
        group: group(),
        tasks: state.tasks,
        medications: [],
        doseLogs: state.doses,
        truncated: false,
        members: state.members,
        documentCount: state.documents,
      });
    if (path === '/groups/' + groupId + '/sync-status')
      return json(route, { membershipVersion: 1, revision: null });
    if (path === '/groups/' + groupId + '/redemptions')
      return json(route, {
        items: Array.from({ length: state.requests }, (_, i) => ({
          id: id(400 + i),
          groupId,
          version: 1,
          userId: id(500 + i),
          status: 'PENDING_APPROVAL',
          name: 'Fictional applicant ' + (i + 1),
          email: null,
        })),
        nextCursor: null,
      });
    if (path === '/groups/' + groupId + '/tasks' && method === 'GET')
      return json(route, { items: state.tasks, nextCursor: null });
    if (path === '/groups/' + groupId + '/medication-logs' && method === 'GET')
      return json(route, { items: state.doses, nextCursor: null });
    const one = /^\/tasks\/([a-f0-9]{24})(\/notes)?$/.exec(path);
    if (one && method === 'GET') {
      if (one[2]) return json(route, { items: [], nextCursor: null });
      const found = state.tasks.find((t) => t.id === one[1]);
      return found ? json(route, found) : error(route, 404, 'NOT_FOUND');
    }
    const ack = /^\/medication-logs\/([a-f0-9]{24})\/ack$/.exec(path);
    if (ack && method === 'POST') {
      const body = request.postDataJSON(),
        found = state.doses.find((d) => d.id === ack[1]);
      state.writes.push({ path, body, ifMatch: request.headers()['if-match'] ?? null });
      if (!found) return error(route, 404, 'NOT_FOUND');
      Object.assign(found, {
        version: found.version + 1,
        status: body.status,
        actedAt: body.actedAt,
        actedBy: me,
        recordedAt: body.actedAt,
      });
      if (body.skipReason) found.skipReason = body.skipReason;
      return json(route, found);
    }
    if (method === 'GET' && path.startsWith('/groups/' + groupId + '/'))
      return json(route, { items: [], nextCursor: null });
    if (path === '/notifications/unread-count') return json(route, { count: 0 });
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
}
const title = (page, name) => page.getByRole('heading', { level: 1, name, exact: true });
async function signIn(page, state, heading = 'My day') {
  await mock(page, state);
  await page.goto('/');
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(title(page, heading)).toBeVisible();
}
const menu = (page) => page.getByRole('navigation', { name: 'Care workspace' });
const card = (page, name) => page.getByRole('article', { name });
const full = (page) => page.getByRole('button', { name: 'Show the full app', exact: true });

test('a care recipient opens on My day: three pages, the next medicine, visits, people to call', async ({
  page,
}) => {
  await signIn(page, busyDay());
  await expect(menu(page).getByRole('button')).toHaveText(['My day', 'Medicines', 'Family']);
  await expect(menu(page).getByRole('button', { name: 'My day' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByText(/^Good (morning|afternoon|evening), Sunita$/)).toBeVisible();
  await expect(page.locator('.simple-view')).toHaveCount(1);
  // The next medicine with its two big buttons, and the rest of the day under it.
  const medicines = card(page, 'Your medicines');
  await expect(medicines.locator('.my-day-next')).toContainText('Fictional tablet C 1 tablet');
  await expect(medicines.getByRole('button', { name: 'I took it' })).toBeVisible();
  await expect(medicines.getByRole('button', { name: 'I did not take it' })).toBeVisible();
  await expect(
    medicines.getByRole('list', { name: 'Later today' }).getByRole('listitem'),
  ).toHaveCount(2);
  // Visits coming up, read only.
  const visits = card(page, 'Coming up');
  await expect(visits.getByText('Fictional pharmacy run')).toBeVisible();
  // An overdue handover is for the family, not "coming up".
  await expect(visits.getByText('Fictional physiotherapy')).toHaveCount(0);
  await expect(visits.getByRole('button')).toHaveCount(0);
  // The first two people to call, ambulance first.
  const calls = card(page, 'Call family');
  await expect(calls.getByRole('listitem')).toHaveCount(2);
  await expect(calls.getByRole('listitem').first()).toContainText('Public ambulance');
  await expect(calls.getByRole('listitem').nth(1)).toContainText('Asha');
  // The full app's parts are not on this page.
  await expect(page.getByRole('heading', { name: 'Needs attention' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Getting started' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Open my emergency details' }).click();
  await expect(page.getByRole('dialog', { name: 'Emergency' })).toBeVisible();
});

test('"I took it" records the dose in the same dialog as everywhere else', async ({ page }) => {
  const state = busyDay();
  await signIn(page, state);
  await card(page, 'Your medicines').getByRole('button', { name: 'I took it' }).click();
  const dialog = page.getByRole('dialog', { name: 'Record dose as taken' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Confirm taken' }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0].path).toBe('/medication-logs/' + id(203) + '/ack');
  expect(state.writes[0].body.status).toBe('TAKEN');
  await expect(card(page, 'Your medicines').locator('.my-day-next')).toContainText(
    'Fictional syrup',
  );
});

test('Medicines and Family are the full pages under plain names', async ({ page }) => {
  await signIn(page, busyDay());
  await menu(page).getByRole('button', { name: 'Medicines' }).click();
  await expect(title(page, 'Medicines')).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Medication views' }).getByRole('button'),
  ).toHaveText(['Doses', 'Week', 'Medicines']);
  await menu(page).getByRole('button', { name: 'Family' }).click();
  await expect(title(page, 'Family')).toBeVisible();
  await expect(full(page)).toBeVisible();
});

test('"Show the full app" switches over and is remembered; "Back to the simple view" returns', async ({
  page,
}) => {
  await signIn(page, busyDay());
  await full(page).click();
  await expect(title(page, 'Today')).toBeVisible();
  await expect(page.locator('.simple-view')).toHaveCount(0);
  await expect(menu(page).getByRole('button', { name: 'Handovers', exact: true })).toBeVisible();
  expect(
    await page.evaluate(() =>
      Object.keys(globalThis.localStorage).filter((k) => k.startsWith('ovi.simple-view.v1:')),
    ),
  ).toEqual(['ovi.simple-view.v1:' + me + ':' + groupId]);
  // After signing in again on this device the full app stays.
  await page.evaluate(() => globalThis.location.reload());
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(title(page, 'Today')).toBeVisible();
  await page.getByRole('button', { name: 'Back to the simple view', exact: true }).click();
  await expect(title(page, 'My day')).toBeVisible();
  await expect(menu(page).getByRole('button')).toHaveText(['My day', 'Medicines', 'Family']);
  expect(
    await page.evaluate(() =>
      Object.keys(globalThis.localStorage).filter((k) => k.startsWith('ovi.simple-view.v1:')),
    ),
  ).toEqual([]);
});

test('nobody else gets the simple view or its switches', async ({ page }) => {
  for (const role of ['PRIMARY_ADMIN', 'FAMILY_MEMBER', 'CAREGIVER']) {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await signIn(page, busyDay({ role }), 'Today');
    await expect(page.getByRole('button', { name: 'Back to the simple view' })).toHaveCount(0);
    await expect(full(page)).toHaveCount(0);
    await expect(page.locator('.simple-view')).toHaveCount(0);
    await page.evaluate(() => globalThis.location.reload());
  }
});
