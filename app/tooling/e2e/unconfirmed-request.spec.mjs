import { expect, test } from '@playwright/test';

// A checklist save is written to the device before it is sent, and removed once the server's
// answer has been handled. If the page closes in between, the next start of the same session
// must show it on Sync as "Unconfirmed request" and never hide it. Every API call is mocked.

const me = '000000000000000000000001',
  groupId = '000000000000000000000002',
  taskId = '000000000000000000000011',
  itemId = '000000000000000000000051',
  timestamp = '2026-12-09T12:00:00Z';
const LOST = 'No confirmation received. Retry the same action from Sync; do not record it again.';
const token = () =>
  'test.' +
  Buffer.from(
    JSON.stringify({ sub: me, sid: me, exp: Math.floor(Date.now() / 1000) + 900 }),
  ).toString('base64url') +
  '.test';

function error(route, status, code) {
  return route.fulfill({
    status,
    json: { error: { code, message: code, details: {}, requestId: 'synthetic-qa' } },
  });
}

/** Signs in to a circle with one accepted handover of this person, with one checklist line. */
async function workspace(page) {
  const state = {
    signedIn: false,
    done: false,
    version: 1,
    // The next checklist save reaches the server, but its answer never reaches the browser.
    loseNextAnswer: false,
    writes: [],
    circleLoads: 0,
    // While set, a circle list is answered only after this promise settles.
    holdCircles: null,
    // The next circle list is refused once.
    failNextCircles: false,
  };
  const group = {
    id: groupId,
    version: 1,
    membershipVersion: 1,
    name: 'Synthetic QA circle',
    timezone: 'Asia/Kolkata',
    recipient: { name: 'Fictional recipient' },
    emergencyContacts: [],
    role: 'CAREGIVER',
    updatedAt: timestamp,
  };
  const task = () => ({
    id: taskId,
    groupId,
    version: state.version,
    assignmentVersion: 1,
    scheduleVersion: 1,
    createdBy: me,
    type: 'ERRAND',
    title: 'Synthetic QA handover',
    scheduledAt: timestamp,
    assigneeId: me,
    assignmentStatus: 'ACCEPTED',
    executionStatus: 'NOT_STARTED',
    isOverdue: false,
    requiresDocumentUpload: false,
    prerequisiteDocIds: [],
    checklist: [
      {
        id: itemId,
        label: 'Review fictional checklist',
        isDone: state.done,
        modifiedAt: timestamp,
      },
    ],
    updatedAt: timestamp,
  });
  const session = () => ({
    accessToken: token(),
    expiresIn: 900,
    user: { id: me, name: 'QA user', timezone: 'Asia/Kolkata', mfaEnabled: false },
  });
  await page.route('**/health/live', (route) =>
    route.fulfill({ json: { status: 'ok', dataMode: 'synthetic' } }),
  );
  await page.route('**/api/v2/**', async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname.replace('/api/v2', ''),
      method = request.method();
    const json = (body) => route.fulfill({ json: body });
    if (path === '/auth/refresh')
      return state.signedIn ? json(session()) : error(route, 401, 'SESSION_REVOKED');
    if (path === '/auth/login') {
      state.signedIn = true;
      return json(session());
    }
    if (path === '/groups') {
      state.circleLoads++;
      if (state.failNextCircles) {
        state.failNextCircles = false;
        return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
      }
      if (state.holdCircles) await state.holdCircles;
      return json({ items: [group], nextCursor: null });
    }
    if (path === '/groups/' + groupId + '/snapshot')
      return json({
        snapshotId: '11111111-1111-4111-8111-111111111111',
        serverTime: new Date().toISOString(),
        group,
        tasks: [task()],
        medications: [],
        doseLogs: [],
        truncated: false,
        members: [{ userId: me, name: 'QA user', role: 'CAREGIVER', version: 1 }],
      });
    if (path === '/groups/' + groupId + '/sync-status')
      return json({ membershipVersion: 1, revision: null });
    if (path === '/notifications/unread-count') return json({ count: 0, capped: false });
    if (path === '/groups/' + groupId + '/tasks' && method === 'GET')
      return json({ items: [task()], nextCursor: null });
    if (path === '/tasks/' + taskId + '/checklist' && method === 'PATCH') {
      const body = request.postDataJSON();
      state.writes.push({ key: request.headers()['idempotency-key'], items: body.items });
      state.done = body.items[0].isDone;
      state.version++;
      if (state.loseNextAnswer) {
        state.loseNextAnswer = false;
        return route.abort('failed');
      }
      return json(task());
    }
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
  await page.goto('/');
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Care overview' })).toBeVisible();
  await page.getByRole('button', { name: 'Handovers', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Care handovers' })).toBeVisible();
  return state;
}

const checklistLine = (page) => page.getByRole('checkbox', { name: 'Review fictional checklist' });
const saveButton = (page) => page.getByRole('button', { name: 'Save checklist' });

/** Ticks the line and saves; the server applies the save but the browser never gets the answer. */
async function saveWithLostAnswer(page, state) {
  await checklistLine(page).click();
  state.loseNextAnswer = true;
  await saveButton(page).click();
  await expect(page.getByText(LOST, { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(1);
}

async function expectUnconfirmedRequest(page) {
  await expect(page.getByRole('heading', { name: 'Sync', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Unconfirmed request' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry same request' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Discard local request' })).toBeEnabled();
}

test('a confirmed checklist save leaves nothing to review after a reload', async ({ page }) => {
  const state = await workspace(page);
  await checklistLine(page).click();
  await saveButton(page).click();
  // The save bar goes once the answer has been handled and the saved request removed.
  await expect(saveButton(page)).toBeHidden();
  await expect(checklistLine(page)).toBeChecked();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Care overview' })).toBeVisible();
  await page.getByRole('button', { name: 'Sync', exact: true }).click();
  await expect(page.getByText('No unconfirmed request in this session.')).toBeVisible();
  expect(state.writes).toHaveLength(1);
});

test('a checklist save with a lost answer is shown for review after a reload', async ({ page }) => {
  const state = await workspace(page);
  await saveWithLostAnswer(page, state);
  await page.reload();
  await expectUnconfirmedRequest(page);
  // Nothing was sent again on its own.
  expect(state.writes).toHaveLength(1);
  // Retrying sends the same request under the same key, and the request is settled.
  await page.getByRole('button', { name: 'Retry same request' }).click();
  await expect(page.getByText('No unconfirmed request in this session.')).toBeVisible();
  expect(state.writes).toHaveLength(2);
  expect(state.writes[1]).toEqual(state.writes[0]);
});

test('it is still shown when the window gains focus while the page starts', async ({ page }) => {
  const state = await workspace(page);
  await saveWithLostAnswer(page, state);
  // After the reload the first circle list is held back, as on a slow connection.
  let release;
  state.holdCircles = new Promise((resolve) => {
    release = resolve;
  });
  state.circleLoads = 0;
  await page.reload();
  await expect.poll(() => state.circleLoads).toBe(1);
  // The person comes back to the window: the page starts a second, newer load of the circles.
  await expect
    .poll(async () => {
      await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('focus')));
      return state.circleLoads;
    })
    .toBeGreaterThan(1);
  state.holdCircles = null;
  release();
  await expectUnconfirmedRequest(page);
  expect(state.writes).toHaveLength(1);
});

test('it is still shown when the first load of the circles fails', async ({ page }) => {
  const state = await workspace(page);
  await saveWithLostAnswer(page, state);
  state.failNextCircles = true;
  await page.reload();
  await expect(page.getByText('Opening your care workspace…')).toBeVisible();
  await expect.poll(() => state.failNextCircles).toBe(false);
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expectUnconfirmedRequest(page);
  expect(state.writes).toHaveLength(1);
});
