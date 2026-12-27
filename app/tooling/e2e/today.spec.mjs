import { expect, test } from '@playwright/test';

// The Today page (Overview, UI/UX step 21): what needs somebody, today's medicines with the
// next dose recorded in place, the week's next handovers, and the way to the Vault and the Team.
// Every API call is mocked; the mock keeps the records in memory and applies a dose record.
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

/** A circle with something of every kind on the page. */
const busyDay = (over = {}) => ({
  role: 'PRIMARY_ADMIN',
  members: [
    member(me, 'QA admin', 'PRIMARY_ADMIN'),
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
    emergencyContacts: [],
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
        user: { id: me, name: 'QA admin', timezone: zone, mfaEnabled: true },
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
async function signIn(page, state) {
  await mock(page, state);
  await page.goto('/');
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(title(page, 'Today')).toBeVisible();
}
const card = (page, name) => page.getByRole('article', { name });
const attention = (page) => card(page, 'Needs attention');
const medicines = (page) => card(page, 'Today’s medicines');
const hash = (page) => new URL(page.url()).hash;

test('the page is headed Today with the care circle’s date; the bare counters are gone', async ({
  page,
}) => {
  await signIn(page, busyDay());
  await expect(page.locator('.today-date')).toHaveText(circleDate());
  // The menu item keeps its name, and so does the page's address.
  await expect(
    page
      .getByRole('navigation', { name: 'Care workspace' })
      .getByRole('button', { name: 'Overview', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  await expect.poll(() => hash(page)).toBe('#/c/' + groupId + '/overview');
  await expect(page).toHaveTitle(/^Overview · /);
  for (const old of ['Open handovers', 'Unconfirmed doses', 'Accessible documents'])
    await expect(page.getByText(old, { exact: true })).toHaveCount(0);
  // The emergency details are still on the page.
  await expect(page.getByRole('heading', { name: 'Fictional recipient' })).toBeVisible();
  expect(
    await page.evaluate(() => globalThis.document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize().width);
});

test('Needs attention lists what needs somebody, most pressing first, and opens each place', async ({
  page,
}) => {
  await signIn(page, busyDay());
  const lines = attention(page).getByRole('listitem');
  await expect(lines.locator('strong')).toHaveText([
    'Fictional physiotherapy is overdue',
    'Fictional pharmacy run is waiting for your answer',
    '1 dose was not marked in time',
    'Fictional clinic visit has nobody assigned',
    '2 people are waiting to join',
  ]);
  await expect(lines.nth(0)).toContainText(
    'Was due yesterday, 5:00 PM · Assigned to Fictional carer',
  );
  await expect(lines.nth(1)).toContainText('Tomorrow, 6:00 PM · Accept or decline');
  await expect(lines.nth(2)).toContainText('Fictional tablet A 1 tablet · 12:01 AM');
  await expect(lines.nth(3)).toContainText('Tomorrow, 10:00 AM');
  // A handover planned for the day after tomorrow with somebody assigned needs nobody yet.
  await expect(attention(page)).not.toContainText('Fictional lab test');

  // Each button is named by its line, so two "Open handover" buttons are told apart.
  await attention(page)
    .getByRole('button', { name: 'Open handover: Fictional physiotherapy is overdue' })
    .click();
  await expect(title(page, 'Handovers')).toBeVisible();
  await expect.poll(() => hash(page)).toBe('#/c/' + groupId + '/handovers/' + id(101));
  await expect(page.getByRole('heading', { name: 'Opened from a link' })).toBeVisible();
  // The browser's Back returns to Today.
  await page.goBack();
  await expect(title(page, 'Today')).toBeVisible();

  await attention(page)
    .getByRole('button', { name: /^Open Medications/ })
    .click();
  await expect(title(page, 'Medications')).toBeVisible();
  await page.goBack();
  await attention(page)
    .getByRole('button', { name: /^Open Team/ })
    .click();
  await expect(title(page, 'Team')).toBeVisible();
});

test('with nothing to attend to the card is not shown, and empty days say so', async ({ page }) => {
  await signIn(page, quietDay());
  await expect(attention(page)).toHaveCount(0);
  await expect(medicines(page).getByText('No doses are scheduled for today.')).toBeVisible();
  await expect(medicines(page).getByRole('progressbar')).toHaveCount(0);
  const handovers = card(page, 'Handovers next 7 days');
  await expect(
    handovers.getByText('No open handover is planned in the next 7 days.'),
  ).toBeVisible();
  // An administrator can plan one from here: Handovers opens on its form.
  await handovers.getByRole('button', { name: 'New handover' }).click();
  await expect(title(page, 'Handovers')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'New handover' })).toBeVisible();
});

test('the next dose is recorded from Today in the dialog Medications uses', async ({ page }) => {
  const state = busyDay();
  await signIn(page, state);
  const today = medicines(page);
  await expect(today.getByRole('progressbar')).toHaveAccessibleName(
    'Doses taken: 1 of 5 taken · 1 missed',
  );
  await expect(today.getByText('1 of 5 taken · 1 missed')).toBeVisible();
  const next = today.locator('.today-next');
  await expect(next).toContainText('Next dose · 11:57 PM');
  await expect(next).toContainText('Fictional tablet C 1 tablet');
  // The doses after it, in time order; recorded and missed ones are not repeated here.
  await expect(today.getByRole('listitem').locator('strong')).toHaveText([
    'Fictional syrup 1 tablet',
    'Fictional drops 1 tablet',
  ]);

  // Skipped asks for its reason, as on Medications; Back records nothing.
  await next.getByRole('button', { name: 'Skipped', exact: true }).click();
  const skip = page.getByRole('dialog', { name: 'Record dose as skipped' });
  await expect(skip.getByLabel('Reason for skipping')).toBeVisible();
  await skip.getByRole('button', { name: 'Back' }).click();
  await expect(skip).toHaveCount(0);
  expect(state.writes).toEqual([]);

  await next.getByRole('button', { name: 'Taken', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Record dose as taken' });
  await expect(dialog).toContainText('Fictional tablet C');
  await expect(dialog).toContainText('Record only an action that already happened.');
  await dialog.getByRole('button', { name: 'Confirm taken' }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]).toMatchObject({
    path: '/medication-logs/' + id(203) + '/ack',
    body: { status: 'TAKEN' },
    ifMatch: '"1"',
  });
  // The page follows: the bar moves and the next dose is the one after.
  await expect(today.getByText('2 of 5 taken · 1 missed')).toBeVisible();
  await expect(next).toContainText('Fictional syrup 1 tablet');
  await expect(title(page, 'Today')).toBeVisible();

  await today.getByRole('button', { name: 'See all of today’s doses' }).click();
  await expect(title(page, 'Medications')).toBeVisible();
});

test('when every dose of the day is recorded the card says so', async ({ page }) => {
  await signIn(
    page,
    quietDay({
      doses: [
        dose(1, 'Fictional tablet A', '00:01', 'TAKEN'),
        dose(2, 'Fictional tablet B', '00:02', 'SKIPPED'),
      ],
    }),
  );
  const today = medicines(page);
  await expect(today.getByText('1 of 2 taken · 1 skipped')).toBeVisible();
  await expect(today.getByText('every dose of today has been recorded')).toBeVisible();
  await expect(today.locator('.today-next')).toHaveCount(0);
  await expect(today.getByRole('button', { name: 'Taken', exact: true })).toHaveCount(0);
});

test('the next handovers of the next 7 days, each with one status, open their handover', async ({
  page,
}) => {
  await signIn(page, busyDay());
  const handovers = card(page, 'Handovers next 7 days');
  await expect(handovers.getByRole('heading', { level: 2 })).toContainText('4 open');
  const rows = handovers.getByRole('listitem');
  // Soonest first; the fourth is behind "See all handovers".
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('Fictional physiotherapy');
  await expect(rows.nth(0)).toContainText('Yesterday, 5:00 PM · Fictional carer');
  await expect(rows.nth(0).locator('.status')).toHaveText('Overdue');
  await expect(rows.nth(1)).toContainText('Fictional clinic visit');
  await expect(rows.nth(1)).toContainText('Tomorrow, 10:00 AM · Not assigned');
  await expect(rows.nth(1).locator('.status')).toHaveText('Unassigned');
  await expect(rows.nth(2)).toContainText('Tomorrow, 6:00 PM · QA admin');
  await expect(rows.nth(2).locator('.status')).toHaveText('Waiting for answer');

  await rows.nth(1).getByRole('button', { name: 'Fictional clinic visit' }).click();
  await expect(title(page, 'Handovers')).toBeVisible();
  await expect.poll(() => hash(page)).toBe('#/c/' + groupId + '/handovers/' + id(103));
  await page.goBack();
  await handovers.getByRole('button', { name: 'See all handovers' }).click();
  await expect.poll(() => hash(page)).toBe('#/c/' + groupId + '/handovers');
});

test('a caregiver sees their own week and nothing only an administrator can act on', async ({
  page,
}) => {
  await signIn(page, busyDay({ role: 'CAREGIVER' }));
  const handovers = card(page, 'Your handovers next 7 days');
  await expect(handovers).toBeVisible();
  await expect(handovers.getByRole('button', { name: 'New handover' })).toHaveCount(0);
  await expect(attention(page).getByRole('listitem').locator('strong')).toHaveText([
    'Fictional physiotherapy is overdue',
    'Fictional pharmacy run is waiting for your answer',
    '1 dose was not marked in time',
  ]);
  // The next dose can be recorded by whoever gives it.
  await expect(medicines(page).getByRole('button', { name: 'Taken', exact: true })).toBeEnabled();
});

test('the Vault and the Team are one press away, each with its count', async ({ page }) => {
  await signIn(page, busyDay());
  const links = page.getByRole('navigation', { name: 'More of this care circle' });
  await expect(links.getByRole('button')).toHaveText(['Vault12 documents', 'Team3 members']);
  await links.getByRole('button', { name: /^Vault/ }).click();
  await expect(title(page, 'Vault')).toBeVisible();
  await page.goBack();
  await links.getByRole('button', { name: /^Team/ }).click();
  await expect(title(page, 'Team')).toBeVisible();
});
