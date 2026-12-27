import { expect, test } from '@playwright/test';

// A checklist save is written to the device before it is sent, and removed once the server's
// answer has been handled. If the page closes in between, the next start of the same session
// must show it in the Sync drawer as a change that was not confirmed, and never hide it. Every
// API call is mocked.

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
    // The next checklist save is refused with this error code.
    refuseNext: '',
    writes: [],
    snapshots: 0,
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
    if (path === '/groups/' + groupId + '/snapshot') {
      state.snapshots++;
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
    }
    if (path === '/groups/' + groupId + '/sync-status')
      return json({ membershipVersion: 1, revision: null });
    if (path === '/notifications/unread-count') return json({ count: 0, capped: false });
    if (path === '/groups/' + groupId + '/tasks' && method === 'GET')
      return json({ items: [task()], nextCursor: null });
    if (path === '/tasks/' + taskId + '/checklist' && method === 'PATCH') {
      const body = request.postDataJSON();
      state.writes.push({ key: request.headers()['idempotency-key'], items: body.items });
      if (state.refuseNext) {
        const code = state.refuseNext;
        state.refuseNext = '';
        return error(route, 409, code);
      }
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
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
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
  // Sync is no page to go to: its drawer opens by itself, and the handover page is paused so
  // that the checklist cannot be saved a second time.
  await expectUnconfirmedRequest(page);
  await expect(saveButton(page)).toHaveCount(0);
}

const drawer = (page) => page.getByRole('dialog', { name: 'Sync' });
const chip = (page) => page.locator('.sync-chip');

/** The Sync drawer has opened by itself, names the change, and the page behind it is paused. */
async function expectUnconfirmedRequest(page) {
  await expect(
    drawer(page).getByRole('heading', { name: 'One change was not confirmed' }),
  ).toBeVisible();
  await expect(
    drawer(page).getByText('Checklist of the handover “Synthetic QA handover”'),
  ).toBeVisible();
  await expect(drawer(page).getByRole('button', { name: 'Try again' })).toBeEnabled();
  await expect(drawer(page).getByRole('button', { name: 'Discard this change' })).toBeEnabled();
  await expect(chip(page)).toHaveText('Needs you');
  await expect(page.locator('.sync-paused')).toBeVisible();
}

test('a confirmed checklist save leaves nothing to review after a reload', async ({ page }) => {
  const state = await workspace(page);
  await checklistLine(page).click();
  await saveButton(page).click();
  // The save bar goes once the answer has been handled and the saved request removed.
  await expect(saveButton(page)).toBeHidden();
  await expect(checklistLine(page)).toBeChecked();
  // The reload comes back to the page that was open (UI/UX step 19).
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Care handovers' })).toBeVisible();
  await expect(chip(page)).toHaveText('Saved');
  await page.getByRole('button', { name: 'Sync: Saved' }).click();
  await expect(drawer(page).getByText('Everything is saved.')).toBeVisible();
  await expect(drawer(page).getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(page.locator('.sync-paused')).toHaveCount(0);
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
  await drawer(page).getByRole('button', { name: 'Try again' }).click();
  // Settled: the drawer closes, the chip says so and the page is back.
  await expect(drawer(page)).toHaveCount(0);
  await expect(chip(page)).toHaveText('Saved');
  await expect(page.locator('.sync-paused')).toHaveCount(0);
  // The reload came back to the page the change was made on (UI/UX step 19), so that is where
  // the person is once it is settled.
  await expect(page.getByRole('heading', { name: 'Care handovers' })).toBeVisible();
  await expect(checklistLine(page)).toBeChecked();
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

// ---- The Sync chip and drawer (UI/UX step 17) ----

const nav = (page) => page.getByRole('navigation', { name: 'Care workspace' });
const noOverflow = (page) =>
  expect
    .poll(() =>
      page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1,
      ),
    )
    .toBe(true);

test('Sync is a chip in the header: it says Saved, and its drawer says when the records were read', async ({
  page,
}) => {
  const state = await workspace(page);
  // No page of its own in the menu, and no "snapshot" line on the pages.
  await expect(nav(page).getByRole('button', { name: 'Sync', exact: true })).toHaveCount(0);
  await expect(page.getByText(/Last confirmed snapshot/)).toHaveCount(0);
  await expect(chip(page)).toHaveText('Saved');
  await noOverflow(page);

  const open = page.getByRole('button', { name: 'Sync: Saved' });
  await open.focus();
  await page.keyboard.press('Enter');
  await expect(drawer(page).getByRole('status')).toHaveText('Everything is saved.');
  await expect(drawer(page).getByText(/^Last updated .+\.$/)).toBeVisible();
  // Nothing is held or waiting, so there is nothing to try again, send or discard.
  for (const name of ['Try again', 'Discard this change', 'Send now'])
    await expect(drawer(page).getByRole('button', { name })).toHaveCount(0);
  const before = state.snapshots;
  await drawer(page).getByRole('button', { name: 'Check for updates' }).click();
  await expect.poll(() => state.snapshots).toBeGreaterThan(before);
  await noOverflow(page);
  // Escape closes the drawer and hands focus back to the chip.
  await page.keyboard.press('Escape');
  await expect(drawer(page)).toHaveCount(0);
  await expect(open).toBeFocused();
  expect(state.writes).toEqual([]);
});

test('a lost answer pauses the page; the change can be discarded after a question, and nothing is sent twice', async ({
  page,
}) => {
  const state = await workspace(page);
  await saveWithLostAnswer(page, state);
  // The summary counts it, and the menu cannot be used until it is settled.
  await expect(drawer(page).getByRole('status').first()).toHaveText('1 change needs you.');
  await expect(drawer(page).getByText('nothing is done twice')).toBeVisible();
  // The drawer can be closed to look at the page; the paused page offers the way back in.
  await drawer(page).getByRole('button', { name: 'Close' }).click();
  await expect(drawer(page)).toHaveCount(0);
  for (const button of await nav(page).getByRole('button').all())
    await expect(button).toBeDisabled();
  await expect(page.getByRole('heading', { name: 'One change was not confirmed' })).toBeVisible();
  await expect(checklistLine(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Open Sync' }).click();
  await expect(drawer(page)).toBeVisible();

  // Discarding asks first and says what it does not undo.
  await drawer(page).getByRole('button', { name: 'Discard this change' }).click();
  const question = page.getByRole('dialog', { name: 'Discard this change?' });
  await expect(question).toContainText('If the server already saved it, it stays saved');
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(drawer(page).getByRole('button', { name: 'Try again' })).toBeEnabled();
  await drawer(page).getByRole('button', { name: 'Discard this change' }).click();
  await question.getByRole('button', { name: 'Discard this change' }).click();
  await expect(drawer(page).getByRole('status').first()).toHaveText('Everything is saved.');
  await expect(chip(page)).toHaveText('Saved');
  await drawer(page).getByRole('button', { name: 'Close' }).click();
  // The page is back where the person was, showing what the server has.
  await expect(page.locator('.sync-paused')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Care handovers' })).toBeVisible();
  await expect(checklistLine(page)).toBeChecked();
  expect(state.writes).toHaveLength(1);
  // Nothing comes back after a reload.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Care handovers' })).toBeVisible();
  await expect(chip(page)).toHaveText('Saved');
  await expect(drawer(page)).toHaveCount(0);
});

// In a test of its own, with no reload after it (see `reload` in shell-actions.mjs).
test("the browser's Back does not leave a paused page, and the address stays", async ({ page }) => {
  const state = await workspace(page);
  await saveWithLostAnswer(page, state);
  // With the drawer open, Back closes the drawer, as it closes any dialog.
  await page.goBack();
  await expect(drawer(page)).toHaveCount(0);
  await expect(page.locator('.sync-paused')).toBeVisible();
  const paused = new URL(page.url()).hash;
  expect(paused).toMatch(/^#\/c\/[0-9a-f]{24}\/handovers$/);
  // With nothing open, Back is refused: the page stays paused where it is.
  await page.goBack();
  await expect(page.locator('.sync-paused')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Handovers' })).toBeVisible();
  await expect.poll(() => new URL(page.url()).hash).toBe(paused);
  for (const button of await nav(page).getByRole('button').all())
    await expect(button).toBeDisabled();
  expect(state.writes).toHaveLength(1);
});

test('a change the server refuses is not offered again: it can only be discarded', async ({
  page,
}) => {
  const state = await workspace(page);
  await checklistLine(page).click();
  state.refuseNext = 'VERSION_CONFLICT';
  await saveButton(page).click();
  await expect(
    drawer(page).getByRole('heading', { name: 'One change was not confirmed' }),
  ).toBeVisible();
  await expect(drawer(page).getByText('The server did not accept this change')).toBeVisible();
  await expect(drawer(page).getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(chip(page)).toHaveText('Needs you');
  // It is still refused, and still not offered again, after a reload.
  await page.reload();
  await expect(drawer(page).getByText('The server did not accept this change')).toBeVisible();
  await expect(drawer(page).getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await drawer(page).getByRole('button', { name: 'Discard this change' }).click();
  await page
    .getByRole('dialog', { name: 'Discard this change?' })
    .getByRole('button', { name: 'Discard this change' })
    .click();
  await expect(chip(page)).toHaveText('Saved');
  expect(state.writes).toHaveLength(1);
});

test('offline, the chip says so and the drawer says what the copy on screen is', async ({
  page,
  context,
}) => {
  await workspace(page);
  await context.setOffline(true);
  await expect(chip(page)).toHaveText('Offline');
  await page.getByRole('button', { name: 'Sync: Offline' }).click();
  await expect(drawer(page).getByRole('status')).toContainText('You are offline.');
  await expect(drawer(page).getByText(/^Last copy from the server: .+\.$/)).toBeVisible();
  await expect(drawer(page).getByRole('button', { name: 'Check for updates' })).toHaveCount(0);
  await drawer(page).getByRole('button', { name: 'Close' }).click();
  await context.setOffline(false);
  await expect(chip(page)).toHaveText('Saved');
});
