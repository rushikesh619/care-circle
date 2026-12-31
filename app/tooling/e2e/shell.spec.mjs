import { expect, test } from '@playwright/test';
import { goTo, openFilters, openSection, openSettings, signOut } from './shell-actions.mjs';

// Workspace header and Settings (UI/UX step 2): circle switcher, notification bell, account menu
// and the Settings page. The SOS button's Emergency view is tested in emergency.spec.mjs. Every
// API call is mocked; nothing reaches a real server.

const userId = '000000000000000000000001',
  groupId = '000000000000000000000002',
  otherGroupId = '000000000000000000000012',
  taskId = '000000000000000000000003',
  timestamp = '2026-12-09T12:00:00Z';
const token =
  'test.' +
  Buffer.from(
    JSON.stringify({ sub: userId, sid: userId, exp: Math.floor(Date.now() / 1000) + 900 }),
  ).toString('base64url') +
  '.test';
const circle = (id, recipient, role) => ({
  id,
  version: 1,
  membershipVersion: 1,
  name: recipient + ' circle',
  timezone: 'Asia/Kolkata',
  recipient: { name: recipient },
  emergencyContacts: [],
  role,
  updatedAt: timestamp,
});
const groups = [
  circle(groupId, 'Fictional recipient', 'FAMILY_MEMBER'),
  circle(otherGroupId, 'Second recipient', 'PRIMARY_ADMIN'),
];
const task = {
  id: taskId,
  groupId,
  version: 3,
  assignmentVersion: 2,
  scheduleVersion: 1,
  createdBy: userId,
  type: 'APPOINTMENT',
  title: 'Fictional clinic visit',
  scheduledAt: timestamp,
  assigneeId: '000000000000000000000009',
  assignmentStatus: 'ACCEPTED',
  executionStatus: 'NOT_STARTED',
  isOverdue: false,
  requiresDocumentUpload: false,
  prerequisiteDocIds: [],
  checklist: [],
  updatedAt: timestamp,
};

function error(route, status, code) {
  return route.fulfill({
    status,
    json: { error: { code, message: code, details: {}, requestId: 'synthetic-qa' } },
  });
}

/**
 * Signs in to a workspace with two care circles. `state` collects what the page asked for;
 * `state.notifications` is the inbox the mocked server holds.
 */
async function workspace(page, state) {
  await page.route('**/api/v2/**', async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname,
      method = request.method();
    if (path === '/api/v2/auth/refresh') return error(route, 401, 'SESSION_REVOKED');
    if (method !== 'GET') state.calls.push(method + ' ' + path + url.search);
    if (path === '/api/v2/auth/login')
      return route.fulfill({
        json: {
          accessToken: token,
          expiresIn: 900,
          user: { id: userId, name: 'Asha Kulkarni', timezone: 'Asia/Kolkata', mfaEnabled: false },
        },
      });
    if (path === '/api/v2/auth/logout' || path === '/api/v2/auth/logout-all')
      return route.fulfill({ status: 204 });
    if (path === '/api/v2/groups')
      return route.fulfill({ json: { items: groups, nextCursor: null } });
    const snapshot = /^\/api\/v2\/groups\/([0-9a-f]{24})\/snapshot$/.exec(path);
    if (snapshot) {
      const group = groups.find((g) => g.id === snapshot[1]);
      state.snapshots.push(group.id);
      return route.fulfill({
        json: {
          snapshotId: '11111111-1111-4111-8111-111111111111',
          serverTime: state.serverTime ?? timestamp,
          group,
          tasks: group.id === groupId ? [task] : [],
          medications: [],
          doseLogs: [],
          truncated: false,
          members: [{ userId, name: 'Asha Kulkarni', role: group.role, version: 1 }],
        },
      });
    }
    if (path === '/api/v2/notifications') {
      state.lists.push(url.search);
      return route.fulfill({ json: { items: state.notifications, nextCursor: null } });
    }
    if (path === '/api/v2/notifications/unread-count')
      return route.fulfill({
        json: {
          // As the server counts: unread updates about the same handover are one entry.
          count: new Set(
            state.notifications
              .filter((n) => n.state === 'UNREAD')
              .map((n) => (n.sourceType === 'TASK' ? n.sourceId : n.id)),
          ).size,
          capped: false,
        },
      });
    if (path === '/api/v2/notifications/read-all' && method === 'POST') {
      const sourceId = url.searchParams.get('sourceId');
      const before = state.notifications.filter((n) => n.state === 'UNREAD').length;
      state.notifications = state.notifications.map((n) =>
        !sourceId || n.sourceId === sourceId ? { ...n, state: 'READ' } : n,
      );
      return route.fulfill({
        json: {
          updated: before - state.notifications.filter((n) => n.state === 'UNREAD').length,
        },
      });
    }
    if (path === '/api/v2/tasks/' + taskId) return route.fulfill({ json: task });
    if (path === '/api/v2/groups/' + groupId + '/tasks')
      return route.fulfill({ json: { items: [task], nextCursor: null } });
    if (path === '/api/v2/privacy-requests')
      return route.fulfill({ json: { items: [], nextCursor: null } });
    const waiting = /^\/api\/v2\/groups\/([0-9a-f]{24})\/redemptions$/.exec(path);
    if (waiting) {
      state.requestLists.push({ group: waiting[1], query: url.search });
      const limit = Number(url.searchParams.get('limit') ?? 20);
      return route.fulfill({
        json: {
          items: Array.from({ length: Math.min(state.requests, limit) }, (_, n) => ({
            id: String(n + 700).padStart(24, '0'),
            groupId: waiting[1],
            version: 1,
            userId: String(n + 800).padStart(24, '0'),
            status: 'PENDING_APPROVAL',
            name: 'Fictional person ' + (n + 1),
            email: null,
          })),
          nextCursor: null,
        },
      });
    }
    const history = /^\/api\/v2\/groups\/[0-9a-f]{24}\/(timeline|audit-logs)$/.exec(path);
    if (history) {
      state.history.push({
        list: history[1],
        from: url.searchParams.get('from'),
        to: url.searchParams.get('to'),
      });
      return route.fulfill({ json: { items: [], nextCursor: null } });
    }
    if (path === '/api/v2/account/notification-preferences')
      return route.fulfill({
        json: {
          emailEnabled: false,
          emailScope: 'ALL',
          allUpdates: false,
          emailDeliverable: false,
        },
      });
    if (path === '/api/v2/auth/mfa/recovery-codes')
      return route.fulfill({ json: { remaining: 0, createdAt: timestamp } });
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
  await page.goto('/');
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
}

const newState = (notifications = []) => ({
  calls: [],
  snapshots: [],
  lists: [],
  history: [],
  notifications,
  // Join requests waiting in the second circle, and each time their list was asked for.
  requests: 0,
  requestLists: [],
});
const menuItems = ['Overview', 'Handovers', 'Medications', 'Vault', 'Timeline', 'Team'],
  barItems = ['Overview', 'Handovers', 'Medications', 'Vault', 'More'];
/** On a phone the menu is a bar at the bottom of the screen (UI/UX step 20). */
const phone = (page) => page.viewportSize().width <= 740;
const menu = (page) => page.getByRole('navigation', { name: 'Care workspace' });
const noOverflow = (page) =>
  expect
    .poll(() =>
      page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1,
      ),
    )
    .toBe(true);

test('circle switcher lists the care circles, switches between them and offers create and join', async ({
  page,
}) => {
  const state = newState();
  await workspace(page, state);
  const switcher = page.getByRole('button', {
    name: /^Select care recipient: Fictional recipient/,
  });
  await expect(switcher).toHaveAttribute('aria-expanded', 'false');

  // Keyboard: Down opens on the current circle, the arrows move, Escape returns to the button.
  await switcher.focus();
  await page.keyboard.press('ArrowDown');
  const menu = page.getByRole('menu', { name: 'Care circles' });
  const current = menu.getByRole('menuitemradio', { name: /Fictional recipient/ });
  await expect(current).toBeFocused();
  await expect(current).toHaveAttribute('aria-checked', 'true');
  await expect(current).toContainText('Family member');
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitemradio', { name: /Second recipient/ })).toBeFocused();
  await page.keyboard.press('End');
  await expect(menu.getByRole('menuitem', { name: 'Join with an invitation' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(current).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(switcher).toBeFocused();

  // Create and join open as full views with a way back; the workspace is unchanged behind them.
  await switcher.click();
  await menu.getByRole('menuitem', { name: 'Create a care circle' }).click();
  await expect(page.getByRole('heading', { name: 'Create a care circle' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await switcher.click();
  await menu.getByRole('menuitem', { name: 'Join with an invitation' }).click();
  await expect(page.getByRole('heading', { name: 'Join a care circle' })).toBeVisible();
  // A workspace tab also leaves the view.
  await page.getByRole('button', { name: 'Handovers', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Handovers', exact: true })).toBeVisible();

  // Choosing the open circle again loads nothing; choosing the other one loads its records.
  await switcher.click();
  await current.click();
  await expect(menu).toHaveCount(0);
  expect(state.snapshots).toEqual([groupId]);
  await switcher.click();
  await menu.getByRole('menuitemradio', { name: /Second recipient/ }).click();
  await expect(
    page.getByRole('button', { name: /^Select care recipient: Second recipient/ }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Second recipient', exact: true })).toBeVisible();
  expect(state.snapshots).toEqual([groupId, otherGroupId]);

  // A click outside closes the list without choosing anything.
  await page.getByRole('button', { name: /^Select care recipient/ }).click();
  await expect(menu).toBeVisible();
  // (The end of the page: on a phone the open list covers the page title.)
  await page.locator('main footer').click();
  await expect(menu).toHaveCount(0);
  expect(state.snapshots).toEqual([groupId, otherGroupId]);
});

test('bell shows the unread count and recent updates, and opens the handover', async ({ page }) => {
  const about = { sourceType: 'TASK', sourceId: taskId, sourceTitle: task.title };
  const state = newState(
    [
      { type: 'TASK_ACCEPTED', actorName: 'Sunita', ...about },
      { type: 'TASK_NOTE_ADDED', actorName: 'Sunita', ...about },
      { type: 'DOSE_REMINDER', sourceType: 'DOSE' },
    ].map((n, i) => ({
      id: String(i + 5).padStart(24, '0'),
      groupId,
      version: 1,
      priority: 'NORMAL',
      state: 'UNREAD',
      createdAt: timestamp,
      ...n,
    })),
  );
  await workspace(page, state);
  const bell = page.getByRole('button', { name: 'Recent notifications' });
  // Two updates on one handover and a dose reminder: two entries, so the badge says 2.
  await expect(page.locator('.bell-badge')).toHaveText('2');
  await expect(page.locator('#bell-unread')).toHaveText('2 unread notifications');
  await expect(bell).toHaveAttribute('aria-describedby', 'bell-unread');

  // The panel asks for the latest ten only, groups updates per handover and closes on Escape.
  // It lists as many unread entries as the badge counted.
  await bell.click();
  const panel = page.getByRole('dialog', { name: 'Recent notifications' });
  await expect(panel.getByRole('listitem')).toHaveCount(2);
  await expect(panel.locator('.recent-unread')).toHaveCount(2);
  expect(state.lists).toEqual(['?limit=10']);
  const entry = panel.getByRole('button', { name: /Sunita accepted “Fictional clinic visit”/ });
  await expect(entry).toContainText('Unread');
  await expect(entry).toContainText('1 earlier update');
  await expect(panel.getByText('Scheduled dose awaiting confirmation')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(bell).toBeFocused();

  // Opening an entry marks that handover's updates read in one request and shows the handover.
  await bell.click();
  await entry.click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'From your notification' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Fictional clinic visit' })).toBeVisible();
  expect(state.calls).toContain('POST /api/v2/notifications/read-all?sourceId=' + taskId);
  await expect(page.locator('.bell-badge')).toHaveText('1');

  // "Mark all as read" clears the rest; "See all notifications" opens the full list.
  await bell.click();
  await panel.getByRole('button', { name: 'Mark all as read' }).click();
  await expect(panel.getByRole('button', { name: 'Mark all as read' })).toHaveCount(0);
  await expect(page.locator('.bell-badge')).toHaveCount(0);
  expect(state.calls).toContain('POST /api/v2/notifications/read-all');
  await expect(bell).not.toHaveClass(/bell-active/);
  await panel.getByRole('button', { name: 'See all notifications' }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Notifications', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Notification inbox' })).toBeVisible();
  // The page has no sidebar item: no item is marked current and the bell shows it is open.
  const sidebar = page.getByRole('navigation', { name: 'Care workspace' });
  await expect(sidebar.getByRole('button')).toHaveText(phone(page) ? barItems : menuItems);
  await expect(sidebar.locator('[aria-current]')).toHaveCount(0);
  await expect(bell).toHaveClass(/bell-active/);
  await sidebar.getByRole('button', { name: 'Overview', exact: true }).click();
  await expect(bell).not.toHaveClass(/bell-active/);
});

test('the page behind an open panel does not scroll, and scrolls again once it is closed', async ({
  page,
  browserName,
  isMobile,
}) => {
  await workspace(page, newState());
  // Short enough that the page behind has somewhere to scroll to.
  await page.setViewportSize({ width: page.viewportSize().width, height: 420 });
  const root = page.locator('html'),
    scrolled = () => page.evaluate(() => Math.round(globalThis.scrollY)),
    // Waits until the page has stopped moving: a finger's drag glides on after it is lifted.
    settle = () =>
      page.evaluate(
        () =>
          new Promise((done) => {
            let last = globalThis.scrollY,
              still = 0;
            const look = () => {
              still = globalThis.scrollY === last ? still + 1 : 0;
              last = globalThis.scrollY;
              if (still >= 12) done();
              else globalThis.requestAnimationFrame(look);
            };
            globalThis.requestAnimationFrame(look);
          }),
      );
  // A finger's drag on the phone-sized run, the wheel elsewhere. The fault was reported from a
  // real phone; among the browsers of this suite it is the wheel that shows it.
  const touch =
    isMobile && browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
  const scrollAt = async (x, y) => {
    if (touch) {
      const at = (dy) => [{ x: Math.round(x), y: Math.round(y - dy) }];
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
      for (let dy = 20; dy <= 160; dy += 20)
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(dy) });
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await page.mouse.move(x, y);
      await page.mouse.wheel(0, 160);
    }
    await settle();
  };
  const scrollOver = async (target) => {
    const box = await target.boundingBox();
    await scrollAt(box.x + box.width / 2, box.y + box.height / 2);
  };
  await scrollOver(page.getByRole('heading', { name: 'Today', exact: true, level: 1 }));
  await expect.poll(scrolled).toBeGreaterThan(0);
  const before = await scrolled();

  await page.getByRole('button', { name: 'Recent notifications' }).click();
  const panel = page.getByRole('dialog', { name: 'Recent notifications' });
  await expect(panel.getByText('You have no notifications yet.')).toBeVisible();
  await expect(root).toHaveClass(/scroll-locked/);
  await expect(root).toHaveCSS('overflow-y', 'hidden');
  // The panel has nothing of its own to scroll, which is when the page behind used to move.
  await scrollOver(panel.getByRole('heading', { name: 'Recent notifications' }));
  await scrollOver(panel.getByText('You have no notifications yet.'));
  expect(await scrolled()).toBe(before);

  // Closing the panel leaves the page where it was and lets it scroll again.
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(root).not.toHaveClass(/scroll-locked/);
  expect(await scrolled()).toBe(before);
  await scrollAt(page.viewportSize().width / 2, 300);
  await expect.poll(scrolled).toBeGreaterThan(before);
});

test('bell panel explains a failed load and can try again', async ({ page }) => {
  const state = newState();
  await workspace(page, state);
  let fail = true;
  await page.route('**/api/v2/notifications?*', (route) =>
    fail ? error(route, 503, 'DEPENDENCY_UNAVAILABLE') : route.fallback(),
  );
  await page.getByRole('button', { name: 'Recent notifications' }).click();
  const panel = page.getByRole('dialog', { name: 'Recent notifications' });
  await expect(panel.getByRole('alert')).toContainText('Your notifications could not be loaded.');
  fail = false;
  await panel.getByRole('button', { name: 'Try again' }).click();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.getByText('You have no notifications yet.')).toBeVisible();
});

test('account menu opens Settings by section and signs out', async ({ page }) => {
  const state = newState();
  await workspace(page, state);
  const account = page.getByRole('button', { name: 'Account menu' });
  await expect(account).toHaveText('AK');
  await account.click();
  const menu = page.getByRole('menu', { name: 'Account' });
  // Who is signed in is shown above the choices, not as one of them.
  const identity = page.locator('.account-menu .menu-header');
  await expect(identity).toContainText('Asha Kulkarni');
  await expect(identity).toContainText('Family member in this care circle');
  await expect(menu.getByRole('menuitem')).toHaveText(['Settings', 'Sign out']);
  // Settings opens at the top of the page, wherever the workspace was scrolled to.
  await page.keyboard.press('Escape');
  await page.evaluate(() => globalThis.scrollTo(0, 300));
  await account.click();
  await menu.getByRole('menuitem', { name: 'Settings' }).click();
  await expect.poll(() => page.evaluate(() => globalThis.scrollY)).toBe(0);

  // One section at a time; the chosen one is marked and its heading takes focus.
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeFocused();
  const sections = page.getByRole('navigation', { name: 'Settings sections' });
  await expect(sections.getByRole('button')).toHaveText([
    'Profile',
    'Appearance',
    'Account security',
    'Notification settings',
    'Privacy and data',
  ]);
  await expect(sections.getByRole('button', { name: 'Profile' })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await expect(page.getByRole('heading', { name: 'Your name' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Password' })).toHaveCount(0);
  await openSection(page, 'Notification settings');
  await expect(page.getByRole('heading', { name: 'Notification settings' })).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Email notifications' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Your name' })).toHaveCount(0);
  await openSection(page, 'Privacy and data');
  await expect(page.getByRole('heading', { name: 'Privacy requests' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Delete account' })).toBeVisible();

  // "Sign out of all devices" asks first; Cancel has focus and changes nothing.
  await openSection(page, 'Account security');
  await expect(page.getByRole('heading', { name: 'Password' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Authenticator', exact: true })).toBeVisible();
  const everywhere = page.getByRole('button', { name: 'Sign out of all devices' });
  await everywhere.click();
  const question = page.getByRole('dialog', { name: 'Sign out of all devices?' });
  await expect(question).toContainText('including this one');
  await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(question).toHaveCount(0);
  await expect(everywhere).toBeFocused();
  expect(state.calls).toEqual(['POST /api/v2/auth/login']);

  // Back to the workspace, then an ordinary sign-out from the menu.
  await page.getByRole('button', { name: 'Back to workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await signOut(page);
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  expect(state.calls).toEqual(['POST /api/v2/auth/login', 'POST /api/v2/auth/logout']);
});

test('sign out of all devices ends every session once confirmed', async ({ page }) => {
  const state = newState();
  await workspace(page, state);
  await openSettings(page, 'Account security');
  await page.getByRole('button', { name: 'Sign out of all devices' }).click();
  await page
    .getByRole('dialog', { name: 'Sign out of all devices?' })
    .getByRole('button', { name: 'Sign out everywhere' })
    .click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  expect(state.calls).toEqual(['POST /api/v2/auth/login', 'POST /api/v2/auth/logout-all']);
});

test('offline: the switcher gives way to the offline label and SOS stays available', async ({
  page,
  context,
}) => {
  // Records synced just now: the offline copy is shown for up to 24 hours.
  const state = { ...newState(), serverTime: new Date().toISOString() };
  await workspace(page, state);
  await page.getByRole('button', { name: 'Handovers', exact: true }).click();
  await context.setOffline(true);
  await expect(page.getByText('Fictional recipient · Offline')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Select care recipient/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Recent notifications' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeDisabled();
  // SOS needs no connection (the Emergency view has its own tests in emergency.spec.mjs).
  await expect(page.getByRole('button', { name: 'SOS: emergency details' })).toBeEnabled();
  await expect(page.locator('.offline-banner')).toContainText('Offline · read-only');
});

/** A day on the care circle's calendar (Asia/Kolkata), this many days from today. */
function circleDay(days) {
  const at = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(at);
}

test('history filters offer today and earlier, and keep From on or before To', async ({ page }) => {
  const state = newState();
  await workspace(page, state);
  await goTo(page, 'Timeline');
  // On a phone the filters open in a sheet.
  await openFilters(page);
  {
    const filters = page.getByRole('group', { name: 'Filter and sort the care timeline' });
    const from = filters.getByLabel('From', { exact: true }),
      to = filters.getByLabel('To', { exact: true });
    // Nothing in a history is dated after today, so the calendar stops there.
    for (const field of [from, to]) {
      await expect(field).toHaveAttribute('min', '1900-01-01');
      await expect(field).toHaveAttribute('max', circleDay(0));
    }
    // Each end limits the other, so the two cannot be picked the wrong way round.
    await from.fill(circleDay(-5));
    await expect(to).toHaveAttribute('min', circleDay(-5));
    await to.fill(circleDay(-2));
    await expect(from).toHaveAttribute('max', circleDay(-2));
    await to.fill('');
    await expect(from).toHaveAttribute('max', circleDay(0));
  }
  // The server was asked for the chosen days, as before.
  const asked = (list) => state.history.filter((h) => h.list === list && h.from && h.to);
  expect(asked('timeline').length).toBeGreaterThan(0);
  // The Audit trail card was removed from this page (UI/UX step 18): its list is not read.
  expect(state.history.filter((h) => h.list === 'audit-logs')).toEqual([]);
});

// ---- The workspace menu (UI/UX step 20) ----

test('the menu has an icon for every page; on a phone it is a bar of four pages and More', async ({
  page,
}) => {
  const state = newState();
  await workspace(page, state);
  const items = menu(page).getByRole('button');
  await expect(items).toHaveText(phone(page) ? barItems : menuItems);
  // Every item is an icon and a name; the icon is decoration.
  for (const item of await items.all()) {
    await expect(item.locator('svg[aria-hidden="true"]')).toHaveCount(1);
    await expect(item.locator('.nav-label')).toBeVisible();
  }
  await expect(menu(page).getByRole('button', { name: 'Overview', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  const more = menu(page).getByRole('button', { name: 'More', exact: true });
  if (!phone(page)) {
    // A wide screen: the list in the sidebar, and no "More".
    await expect(more).toHaveCount(0);
    await goTo(page, 'Timeline');
    await expect(menu(page).getByRole('button', { name: 'Timeline', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByRole('dialog')).toHaveCount(0);
    return;
  }
  // The bar stays at the bottom of the screen, also when the page is scrolled to its end, and
  // the end of the page is not under it.
  const bar = () => menu(page).boundingBox();
  const height = page.viewportSize().height;
  expect(Math.round((await bar()).y + (await bar()).height)).toBe(height);
  await page.evaluate(() => globalThis.scrollTo(0, globalThis.document.body.scrollHeight));
  expect(Math.round((await bar()).y + (await bar()).height)).toBe(height);
  const footer = await page.locator('main footer').boundingBox();
  expect(footer.y + footer.height).toBeLessThanOrEqual((await bar()).y + 1);
  // Each item is large enough to press.
  for (const item of await items.all()) {
    const box = await item.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
  }
  await noOverflow(page);

  // "More" opens a sheet with the pages that are not on the bar.
  await expect(more).not.toHaveAttribute('aria-current');
  await more.click();
  const sheet = page.getByRole('dialog', { name: 'More' });
  await expect(sheet.locator('.nav-sheet').getByRole('button')).toHaveText(['Timeline', 'Team']);
  await sheet.getByRole('button', { name: 'Timeline', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Timeline' })).toBeVisible();
  // The page behind "More" is open: "More" is the marked item, and none of the four is.
  await expect(more).toHaveAttribute('aria-current', 'true');
  await expect(menu(page).locator('[aria-current="page"]:visible')).toHaveCount(0);
  // In the sheet the open page is marked; Escape closes it and focus returns to "More".
  await more.click();
  await expect(sheet.getByRole('button', { name: 'Timeline', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(more).toBeFocused();
  // The browser's Back closes the sheet too, and stays on the page (UI/UX step 19).
  await more.click();
  await expect(sheet).toBeVisible();
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Timeline' })).toBeVisible();
  // A page on the bar takes the mark back.
  await goTo(page, 'Vault');
  await expect(more).not.toHaveAttribute('aria-current');
  await expect(menu(page).getByRole('button', { name: 'Vault', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await noOverflow(page);
});

test('an administrator sees on Team how many join requests are waiting', async ({ page }) => {
  const state = newState();
  state.requests = 2;
  await workspace(page, state);
  const team = menu(page).getByRole('button', { name: 'Team', exact: true }),
    more = menu(page).getByRole('button', { name: 'More', exact: true }),
    counted = phone(page) ? more : team;
  // The first circle is not this person's to administer: no count, and its list is not asked for.
  await expect(menu(page).locator('.nav-count')).toHaveCount(0);
  expect(state.requestLists).toEqual([]);

  // The second circle is: the count is on Team (on a phone, on "More", which Team is behind).
  await page.getByRole('button', { name: /^Select care recipient/ }).click();
  await page
    .getByRole('menu', { name: 'Care circles' })
    .getByRole('menuitemradio', { name: /Second recipient/ })
    .click();
  await expect(counted.locator('.nav-count')).toHaveText('2');
  // The figure is decoration; its meaning is read out after the item's name, which stays "Team".
  await expect(counted).toHaveAccessibleDescription('2 join requests are waiting');
  expect(state.requestLists.at(-1)).toEqual({
    group: otherGroupId,
    query: '?limit=10&status=PENDING_APPROVAL',
  });
  if (phone(page)) {
    await more.click();
    const inSheet = page
      .getByRole('dialog', { name: 'More' })
      .getByRole('button', { name: 'Team', exact: true });
    await expect(inSheet.locator('.nav-count')).toHaveText('2');
    await expect(inSheet).toHaveAccessibleDescription('2 join requests are waiting');
    await page.keyboard.press('Escape');
  }
  await noOverflow(page);

  // Counted again with the next fresh records (here: the window is returned to). More than
  // nine is shown as "9+".
  state.requests = 14;
  state.serverTime = '2026-12-09T12:05:00Z';
  await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('focus')));
  await expect(counted.locator('.nav-count')).toHaveText('9+');
  await expect(counted).toHaveAccessibleDescription('More than 9 join requests are waiting');

  // Back in the first circle the count is gone.
  await page.getByRole('button', { name: /^Select care recipient/ }).click();
  await page
    .getByRole('menu', { name: 'Care circles' })
    .getByRole('menuitemradio', { name: /Fictional recipient/ })
    .click();
  await expect(menu(page).locator('.nav-count')).toHaveCount(0);
});

test('with Settings in front, no page of the menu is marked as open', async ({ page }) => {
  const state = newState();
  await workspace(page, state);
  await goTo(page, 'Handovers');
  await openSettings(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(menu(page).locator('[aria-current]')).toHaveCount(0);
  // The menu still leads back to a page.
  await goTo(page, 'Medications');
  await expect(page.getByRole('heading', { level: 1, name: 'Medications' })).toBeVisible();
});
