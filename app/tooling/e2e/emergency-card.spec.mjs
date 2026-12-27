import { expect, test } from '@playwright/test';
import { openSettings, signOut } from './shell-actions.mjs';

// Emergency details kept on the device (UI/UX step 4): the copy the SOS button falls back to
// when there is no connection, and every moment it is erased. Every API call is mocked; "the
// server is down" means its requests fail the way a lost connection does.

const userA = '0000000000000000000000a1',
  userB = '0000000000000000000000b1',
  groupA = '0000000000000000000000a2',
  groupB = '0000000000000000000000b2',
  timestamp = '2026-12-09T12:00:00Z';
const tokenFor = (userId, seconds = 900) =>
  'test.' +
  Buffer.from(
    JSON.stringify({ sub: userId, sid: userId, exp: Math.floor(Date.now() / 1000) + seconds }),
  ).toString('base64url') +
  '.test';
const contact = (n, name, category, phone, priority, extra = {}) => ({
  id: String(n).padStart(24, '0'),
  name,
  category,
  phone,
  priority,
  ...extra,
});
const circle = (id, recipient, role = 'FAMILY_MEMBER') => ({
  id,
  version: 1,
  membershipVersion: 1,
  name: 'Synthetic QA circle',
  timezone: 'Asia/Kolkata',
  recipient: {
    name: recipient,
    dob: '1950-03-04',
    gender: 'FEMALE',
    bloodGroup: 'B+',
    allergies: [{ name: 'Penicillin', details: 'Rash' }],
    chronicConditions: [],
  },
  emergencyContacts: [
    contact(41, 'Asha', 'FAMILY', '+919876543210', 1, { notes: 'Daughter' }),
    contact(43, 'Public ambulance', 'AMBULANCE', '108', 2),
  ],
  preferredHospital: 'Ruby Hall Clinic, Pune',
  insurance: { provider: 'Star Health', policyNumber: 'P-700/2026', tpaPhone: '+91 22 23456789' },
  role,
  updatedAt: timestamp,
});
const medicine = (groupId, n, name, isActive) => ({
  id: String(n).padStart(24, '0'),
  groupId,
  version: 1,
  scheduleVersion: 1,
  timezone: 'Asia/Kolkata',
  isActive,
  updatedAt: timestamp,
  name,
  dosage: '500 mg',
  instructions: 'After food',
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

/**
 * A mocked server. `state.up` false makes every request fail like a lost connection;
 * `state.refresh` is how it answers a session renewal: 'session' (accepted), 'refuse' (401, the
 * session was withdrawn or is unknown), 'expired' (401, the session ran out and nobody withdrew
 * it) or 'down' (no answer while the rest still works). `state.expired` makes every other
 * signed-in request answer that the session ran out.
 */
function newServer(overrides = {}) {
  return {
    up: true,
    refresh: 'refuse',
    revoked: false,
    expired: false,
    // Renewals asked for, whether or not they got an answer.
    refreshes: 0,
    dataMode: 'synthetic',
    userId: userA,
    tokenSeconds: 900,
    groups: [circle(groupA, 'Fictional recipient')],
    serverTime: timestamp,
    ...overrides,
  };
}
async function serve(page, state) {
  const session = () => ({
    accessToken: tokenFor(state.userId, state.tokenSeconds),
    expiresIn: 900,
    user: { id: state.userId, name: 'QA user', timezone: 'Asia/Kolkata', mfaEnabled: false },
  });
  await page.route('**/health/live', (route) =>
    state.up
      ? route.fulfill({ json: { status: 'ok', dataMode: state.dataMode } })
      : route.abort('internetdisconnected'),
  );
  await page.route('**/api/v2/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v2/auth/refresh') state.refreshes++;
    if (!state.up) return route.abort('internetdisconnected');
    if (path === '/api/v2/auth/refresh') {
      if (state.refresh === 'down') return route.abort('internetdisconnected');
      if (state.refresh === 'session') return route.fulfill({ json: session() });
      return error(route, 401, state.refresh === 'expired' ? 'SESSION_EXPIRED' : 'SESSION_REVOKED');
    }
    if (path === '/api/v2/auth/login') {
      // Signing in starts a session that later renewals find.
      state.refresh = 'session';
      state.revoked = false;
      state.expired = false;
      return route.fulfill({ json: session() });
    }
    // A session that ran out is refused everywhere, signing out included.
    if (state.expired) return error(route, 401, 'SESSION_EXPIRED');
    if (path === '/api/v2/auth/logout') {
      // The session ends for every tab that holds it.
      state.refresh = 'refuse';
      state.revoked = true;
      return route.fulfill({ status: 204, body: '' });
    }
    if (state.revoked) return error(route, 401, 'SESSION_REVOKED');
    if (path === '/api/v2/groups')
      return route.fulfill({ json: { items: state.groups, nextCursor: null } });
    const group = state.groups.find((g) => path === '/api/v2/groups/' + g.id + '/snapshot');
    if (group)
      return route.fulfill({
        json: {
          snapshotId: '11111111-1111-4111-8111-111111111111',
          serverTime: state.serverTime,
          group,
          tasks: [],
          medications: [
            medicine(group.id, 51, 'Metformin', true),
            medicine(group.id, 52, 'Stopped tablet', false),
          ],
          doseLogs: [],
          truncated: false,
          members: [{ userId: state.userId, name: 'QA user', role: group.role, version: 1 }],
        },
      });
    if (/^\/api\/v2\/groups\/[a-f0-9]{24}\/snapshot$/.test(path))
      return error(route, 403, 'NOT_GROUP_MEMBER');
    if (/^\/api\/v2\/groups\/[a-f0-9]{24}\/sync-status$/.test(path))
      return route.fulfill({ json: { membershipVersion: 1, revision: null } });
    if (path === '/api/v2/notifications/unread-count')
      return route.fulfill({ json: { count: 0, capped: false } });
    if (/^\/api\/v2\/groups\/[a-f0-9]{24}\/tasks$/.test(path))
      return route.fulfill({ json: { items: [], nextCursor: null } });
    if (path === '/api/v2/privacy-requests')
      return route.fulfill({ json: { items: [], nextCursor: null } });
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
}
async function signIn(page) {
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
}
async function workspace(page, state) {
  await serve(page, state);
  await page.goto('/');
  await signIn(page);
}

/** What the device holds: one entry per stored card, described without decrypting it. */
const stored = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = globalThis.indexedDB.open('carecircle-emergency-card-v1', 1);
        // Same shape the app creates, so looking never leaves a database the app cannot use.
        open.onupgradeneeded = () => open.result.createObjectStore('cards');
        open.onerror = () => reject(new Error('Device storage unavailable'));
        open.onsuccess = () => {
          const db = open.result,
            store = db.transaction('cards', 'readonly').objectStore('cards');
          const keys = store.getAllKeys(),
            values = store.getAll();
          values.onerror = () => reject(new Error('Device storage read failed'));
          values.onsuccess = () => {
            db.close();
            resolve(
              values.result.map((value, i) => ({
                circle: keys.result[i],
                owner: value.owner,
                keyKind: Object.prototype.toString.call(value.key),
                extractable: value.key.extractable,
                // The stored bytes read as text: anything legible here is not encrypted.
                bytes: new globalThis.TextDecoder().decode(value.ciphertext),
              })),
            );
          };
        };
      }),
  );
const circlesStored = async (page) => (await stored(page)).map((c) => c.circle).sort();

const sos = (page) => page.getByRole('button', { name: 'SOS: emergency details', exact: true });
const view = (page) => page.getByRole('dialog', { name: 'Emergency' });
const savedPanel = (page) =>
  page.getByRole('region', { name: 'Emergency details saved on this device' });

test('emergency details are kept encrypted and open at the sign-in screen with no connection', async ({
  page,
}) => {
  const state = newServer({ dataMode: 'real' });
  await workspace(page, state);
  await expect.poll(() => circlesStored(page)).toEqual([groupA]);
  const [card] = await stored(page);
  expect(card.keyKind).toBe('[object CryptoKey]');
  expect(card.extractable).toBe(false);
  expect(card.owner).toMatch(/^[a-f0-9]{64}$/);
  for (const legible of ['Penicillin', 'Fictional recipient', 'Metformin', '9876543210', userA])
    expect(card.bytes).not.toContain(legible);

  // No connection at all: the page is opened again and the session cannot be checked.
  state.up = false;
  await page.reload();
  const panel = savedPanel(page);
  await expect(panel).toContainText('Ovi cannot reach the server, so you are not signed in.');
  await expect(panel).toContainText('Fictional recipient');
  await expect(panel).toContainText('Last synced 9 Dec 2026, 5:30 pm');
  // Nothing of the details is on the sign-in screen itself.
  await expect(page.getByText('Penicillin')).toHaveCount(0);
  await expect(page.getByLabel('Email address')).toBeVisible();

  const open = panel.getByRole('button', {
    name: 'SOS: emergency details for Fictional recipient',
  });
  await open.click();
  const emergency = view(page);
  await expect(
    emergency.getByText('Saved on this device · last synced 9 Dec 2026, 5:30 pm'),
  ).toBeVisible();
  await expect(emergency.getByText('This is the copy kept on this device.')).toBeVisible();
  await expect(emergency.getByText('Penicillin')).toBeVisible();
  await expect(emergency.getByText('Reaction: Rash')).toBeVisible();
  await expect(emergency.getByText('B+')).toBeVisible();
  await expect(emergency.getByText('Metformin')).toBeVisible();
  await expect(emergency.getByText('Stopped tablet')).toHaveCount(0);
  await expect(emergency.getByText('Ruby Hall Clinic, Pune')).toBeVisible();
  await expect(
    emergency.getByRole('link', { name: /^Directions to Ruby Hall Clinic, Pune/ }),
  ).toBeVisible();
  // The flow is remembered from the last visit, so the real flow still dials with no connection.
  await expect(emergency.getByRole('link', { name: /Call 112/ })).toHaveAttribute(
    'href',
    'tel:112',
  );
  await expect(
    emergency.getByRole('link', { name: 'Call Asha on +91 98765 43210' }),
  ).toHaveAttribute('href', 'tel:+919876543210');
  // Nothing can be edited from a saved copy.
  await expect(emergency.getByRole('button', { name: 'Add now' })).toHaveCount(0);
  await emergency.getByRole('button', { name: 'Close' }).click();
  await expect(emergency).toHaveCount(0);
  await expect(open).toBeFocused();

  // The connection returns: the session is restored without reloading the page.
  state.up = true;
  await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('online')));
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await expect(savedPanel(page)).toHaveCount(0);
  expect(await circlesStored(page)).toEqual([groupA]);
});

test('the synthetic flow shows the saved copy without call links', async ({ page }) => {
  const state = newServer();
  await workspace(page, state);
  await expect.poll(() => circlesStored(page)).toEqual([groupA]);
  state.up = false;
  await page.reload();
  await savedPanel(page).getByRole('button', { name: /^SOS/ }).click();
  await expect(view(page).getByText('Calling is switched off in this staging app')).toBeVisible();
  await expect(view(page).getByRole('link', { name: /Call/ })).toHaveCount(0);
  await expect(view(page).getByText('+91 98765 43210')).toBeVisible();
});

test('a session the server refuses erases the saved details', async ({ page }) => {
  const state = newServer();
  await workspace(page, state);
  await expect.poll(() => circlesStored(page)).toEqual([groupA]);
  state.refresh = 'refuse';
  await page.reload();
  await expect(page.getByLabel('Email address')).toBeVisible();
  await expect(savedPanel(page)).toHaveCount(0);
  await expect.poll(() => circlesStored(page)).toEqual([]);
});

/** The session reaches the end of its time on the server; nobody withdrew it. */
function runOut(state) {
  state.refresh = 'expired';
  state.expired = true;
}
const expiredNotice =
  'Your session has ended, so you are not signed in. ' +
  'The emergency details last saved here still open. Sign in to see current records.';

test('a session that ran out keeps the saved details at the next start, and signing in continues', async ({
  page,
}) => {
  const state = newServer({ dataMode: 'real' });
  await workspace(page, state);
  await expect.poll(() => circlesStored(page)).toEqual([groupA]);
  runOut(state);
  await page.reload();
  await expect(page.getByLabel('Email address')).toBeVisible();
  const panel = savedPanel(page);
  await expect(panel).toContainText(expiredNotice);
  await expect(panel).toContainText('Fictional recipient');
  // Nothing of the details is on the sign-in screen itself.
  await expect(page.getByText('Penicillin')).toHaveCount(0);
  await expect.poll(() => circlesStored(page)).toEqual([groupA]);

  await panel
    .getByRole('button', { name: 'SOS: emergency details for Fictional recipient' })
    .click();
  const emergency = view(page);
  await expect(
    emergency.getByText('Saved on this device · last synced 9 Dec 2026, 5:30 pm'),
  ).toBeVisible();
  await expect(emergency.getByText('This is the copy kept on this device.')).toBeVisible();
  await expect(emergency.getByText('Penicillin')).toBeVisible();
  // The real flow's call buttons work from the saved copy.
  await expect(emergency.getByRole('link', { name: /Call 112/ })).toHaveAttribute(
    'href',
    'tel:112',
  );
  await emergency.getByRole('button', { name: 'Close' }).click();
  await expect(emergency).toHaveCount(0);

  // The same account signs in again: the details were never erased.
  await signIn(page);
  await expect(savedPanel(page)).toHaveCount(0);
  await expect.poll(() => circlesStored(page)).toEqual([groupA]);
});

test('a session that runs out while the app is open keeps the saved details', async ({ page }) => {
  const state = newServer();
  await workspace(page, state);
  await expect.poll(() => circlesStored(page)).toEqual([groupA]);
  runOut(state);
  // The next check with the server finds the session ended.
  await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('focus')));
  await expect(page.getByLabel('Email address')).toBeVisible({ timeout: 15000 });
  await expect(page.getByText('Your session has expired. Please sign in again.')).toBeVisible();
  await expect(savedPanel(page)).toContainText(expiredNotice);
  await expect.poll(() => circlesStored(page)).toEqual([groupA]);
});

test('details kept after a session ran out are erased once the server says it was withdrawn', async ({
  page,
}) => {
  const state = newServer();
  await workspace(page, state);
  await expect.poll(() => circlesStored(page)).toEqual([groupA]);
  runOut(state);
  await page.reload();
  await expect(savedPanel(page)).toContainText(expiredNotice);
  // For example "sign out of all devices" on another device, or a password change.
  state.refresh = 'refuse';
  await page.reload();
  await expect(page.getByLabel('Email address')).toBeVisible();
  await expect(savedPanel(page)).toHaveCount(0);
  await expect.poll(() => circlesStored(page)).toEqual([]);
});

test('signing out after the session ran out still erases the saved details', async ({ page }) => {
  const state = newServer();
  await workspace(page, state);
  await expect.poll(() => circlesStored(page)).toEqual([groupA]);
  runOut(state);
  await signOut(page);
  await expect(page.getByLabel('Email address')).toBeVisible();
  await expect(savedPanel(page)).toHaveCount(0);
  await expect.poll(() => circlesStored(page)).toEqual([]);
});

test('another account signing in after a session ran out erases the first account’s details', async ({
  page,
}) => {
  const state = newServer();
  await workspace(page, state);
  await expect.poll(() => circlesStored(page)).toEqual([groupA]);
  runOut(state);
  await page.reload();
  await expect(savedPanel(page)).toContainText(expiredNotice);
  state.userId = userB;
  state.groups = [circle(groupB, 'Second recipient')];
  await signIn(page);
  await expect.poll(() => circlesStored(page)).toEqual([groupB]);
});

test('signing out erases the saved details', async ({ page }) => {
  const state = newServer();
  await workspace(page, state);
  await expect.poll(() => circlesStored(page)).toEqual([groupA]);
  await signOut(page);
  await expect(page.getByLabel('Email address')).toBeVisible();
  await expect(savedPanel(page)).toHaveCount(0);
  await expect.poll(() => circlesStored(page)).toEqual([]);
});

test('signing out in one tab ends the session and the saved details in the other tab too', async ({
  page,
  context,
}) => {
  const state = newServer();
  await workspace(page, state);
  await expect.poll(() => circlesStored(page)).toEqual([groupA]);
  // A second tab restores the same session.
  const other = await context.newPage();
  await serve(other, state);
  await other.goto('/');
  await expect(other.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();

  await signOut(page);
  await expect(page.getByLabel('Email address')).toBeVisible();
  // The other tab learns that the details were erased, checks its session and is signed out.
  await expect(other.getByLabel('Email address')).toBeVisible();
  await expect(savedPanel(other)).toHaveCount(0);
  await expect.poll(() => circlesStored(other)).toEqual([]);
});

test('another account signing in on the device erases the first account’s details', async ({
  page,
}) => {
  const state = newServer();
  await workspace(page, state);
  await expect.poll(() => circlesStored(page)).toEqual([groupA]);
  // The first account's session cannot be checked, so its copy is still offered...
  state.refresh = 'down';
  await page.reload();
  await expect(savedPanel(page)).toContainText('Fictional recipient');
  // ...until someone else signs in here.
  state.userId = userB;
  state.groups = [circle(groupB, 'Second recipient')];
  await signIn(page);
  await expect.poll(() => circlesStored(page)).toEqual([groupB]);
  state.up = false;
  await page.reload();
  await expect(savedPanel(page)).toContainText('Second recipient');
  await expect(savedPanel(page)).not.toContainText('Fictional recipient');
});

test('leaving a care circle erases that circle’s details and keeps the others', async ({
  page,
}) => {
  const state = newServer({
    groups: [circle(groupA, 'Fictional recipient'), circle(groupB, 'Second recipient')],
  });
  await workspace(page, state);
  await expect.poll(() => circlesStored(page)).toEqual([groupA]);
  await page.getByRole('button', { name: /^Select care recipient/ }).click();
  await page
    .getByRole('menu', { name: 'Care circles' })
    .getByRole('menuitemradio', { name: /Second recipient/ })
    .click();
  await expect.poll(() => circlesStored(page)).toEqual([groupA, groupB]);
  // Removed from the first circle: the next time the circles load, its copy goes.
  state.groups = [circle(groupB, 'Second recipient')];
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await expect.poll(() => circlesStored(page)).toEqual([groupB]);
});

test('Settings: switching the copy off erases it and stops saving; switching on saves again', async ({
  page,
}) => {
  const state = newServer();
  await workspace(page, state);
  await expect.poll(() => circlesStored(page)).toEqual([groupA]);
  await openSettings(page, 'Privacy and data');
  const keep = page.getByRole('checkbox', { name: 'Keep emergency details on this device' });
  await expect(keep).toBeChecked();
  await expect(page.getByText('Saved now: 1 care circle.')).toBeVisible();
  await expect(
    page.getByText('Anyone holding this device unlocked can open that copy'),
  ).toBeVisible();

  await keep.uncheck();
  await expect(
    page.getByText('Switched off. The emergency details kept on this device were erased.'),
  ).toBeVisible();
  await expect(page.getByText('Nothing is kept on this device.')).toBeVisible();
  await expect.poll(() => circlesStored(page)).toEqual([]);
  // The choice belongs to the device: it holds after a reload, and nothing is saved again.
  // (The reload comes back to the Settings section that was open: UI/UX step 19.)
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Privacy and data' })).toBeVisible();
  await expect(keep).not.toBeChecked();
  expect(await circlesStored(page)).toEqual([]);

  await keep.check();
  await expect(page.getByText('Switched on.')).toBeVisible();
  await expect.poll(() => circlesStored(page)).toEqual([groupA]);
  await expect(page.getByText('Saved now: 1 care circle.')).toBeVisible();
});

test('offline past 24 hours: the workspace locks but SOS opens the saved copy', async ({
  page,
  context,
}) => {
  // Records the server last confirmed more than a day ago.
  const state = newServer({ serverTime: new Date(Date.now() - 25 * 3600000).toISOString() });
  await workspace(page, state);
  await expect.poll(() => circlesStored(page)).toEqual([groupA]);
  await context.setOffline(true);
  await expect(page.getByRole('heading', { name: 'Workspace unavailable' })).toBeVisible();
  await expect(
    page.getByText('The emergency details saved on this device still open from the SOS button.'),
  ).toBeVisible();
  await expect(sos(page)).toBeEnabled();
  await sos(page).click();
  const emergency = view(page);
  await expect(emergency.getByText('Saved on this device · last synced')).toBeVisible();
  await expect(emergency.getByText('Penicillin')).toBeVisible();
  await expect(emergency.getByText('Metformin')).toBeVisible();
  await expect(emergency.getByRole('button', { name: 'Add now' })).toHaveCount(0);
  await emergency.getByRole('button', { name: 'Close' }).click();
  await expect(sos(page)).toBeFocused();
});

test('a session renewal with no connection keeps the records on screen, then renews on reconnect', async ({
  page,
}) => {
  test.setTimeout(60000);
  // The session is due for renewal about a second after sign-in.
  const state = newServer({ tokenSeconds: 61, serverTime: new Date().toISOString() });
  await serve(page, state);
  await page.goto('/');
  await signIn(page);
  // The connection drops once the workspace has loaded; the next renewal gets no answer.
  state.up = false;
  const renewalsBefore = state.refreshes;
  await expect.poll(() => state.refreshes, { timeout: 10000 }).toBeGreaterThan(renewalsBefore);
  // Not a refusal: the last records stay, read-only, and nothing is erased.
  await expect(page.locator('.offline-banner')).toContainText('Offline · read-only');
  await expect(page.getByRole('heading', { name: 'Fictional recipient' })).toBeVisible();
  await expect(page.getByText('Unable to refresh your session')).toHaveCount(0);
  await expect(page.getByLabel('Email address')).toHaveCount(0);
  expect(await circlesStored(page)).toEqual([groupA]);

  // Back online: the renewal is tried again by itself and the workspace is usable.
  state.tokenSeconds = 900;
  state.up = true;
  const renewalsOffline = state.refreshes;
  await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('online')));
  await expect(page.locator('.offline-banner')).toBeHidden({ timeout: 20000 });
  await expect.poll(() => state.refreshes, { timeout: 20000 }).toBeGreaterThan(renewalsOffline);
  await expect(page.getByRole('button', { name: /^Select care recipient/ })).toBeVisible();
});
