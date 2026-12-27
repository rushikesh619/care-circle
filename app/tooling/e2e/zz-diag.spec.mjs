import { expect, test } from '@playwright/test';
import { goTo, openSection, openSettings, signOut } from './shell-actions.mjs';

// Page addresses (UI/UX step 19): every page of the signed-in app, and a handover opened on its
// own, has an address after "#". A reload comes back to it, the browser's Back and Forward move
// between pages, and a link opens it, also through sign-in. Every API call is mocked; nothing
// reaches a real server.

const userId = '000000000000000000000001',
  groupId = '000000000000000000000002',
  otherGroupId = '000000000000000000000012',
  foreignGroupId = '0000000000000000000000ff',
  invitedGroupId = '000000000000000000000022',
  inviteCode = 'Ab3-_'.repeat(8) + 'xyz',
  taskId = '000000000000000000000003',
  missingTaskId = '0000000000000000000000aa',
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
  circle(groupId, 'Fictional recipient', 'PRIMARY_ADMIN'),
  circle(otherGroupId, 'Second recipient', 'FAMILY_MEMBER'),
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
  assigneeId: userId,
  assignmentStatus: 'ACCEPTED',
  executionStatus: 'NOT_STARTED',
  isOverdue: false,
  requiresDocumentUpload: false,
  prerequisiteDocIds: [],
  checklist: [],
  updatedAt: timestamp,
};
const notification = {
  id: '000000000000000000000021',
  groupId,
  version: 1,
  type: 'TASK_ASSIGNED',
  priority: 'NORMAL',
  state: 'UNREAD',
  sourceType: 'TASK',
  sourceId: taskId,
  sourceTitle: 'Fictional clinic visit',
  actorName: 'Meera',
  createdAt: timestamp,
};

function error(route, status, code) {
  return route.fulfill({
    status,
    json: { error: { code, message: code, details: {}, requestId: 'synthetic-qa' } },
  });
}

const newState = () => ({
  // After signing in the session is found again by a reload.
  session: false,
  snapshots: [],
  notes: [],
  notifications: [notification],
  // The circles of the account; accepting the invitation adds one.
  groups: [...groups],
  accepts: [],
});

/** Mocks the server for an account in two care circles. */
async function mock(page, state) {
  const session = () => ({
    accessToken: token,
    expiresIn: 900,
    user: { id: userId, name: 'Asha Kulkarni', timezone: 'Asia/Kolkata', mfaEnabled: false },
  });
  await page.route('**/api/v2/**', async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname.replace('/api/v2', ''),
      method = request.method();
    const json = (body) => route.fulfill({ json: body });
    const page0 = () => json({ items: [], nextCursor: null });
    if (path === '/auth/refresh')
      return state.session ? json(session()) : error(route, 401, 'SESSION_REVOKED');
    if (path === '/auth/login') {
      state.session = true;
      return json(session());
    }
    if (path === '/auth/logout') {
      state.session = false;
      return route.fulfill({ status: 204 });
    }
    if (path === '/groups') return json({ items: state.groups, nextCursor: null });
    if (path === '/invites/accept' && method === 'POST') {
      state.accepts.push(request.postDataJSON());
      state.loadedBeforeJoining = state.snapshots.length;
      state.groups = [...state.groups, circle(invitedGroupId, 'Invited recipient', 'CAREGIVER')];
      return route.fulfill({
        status: 202,
        json: {
          id: '000000000000000000000041',
          groupId: invitedGroupId,
          version: 1,
          userId,
          status: 'APPROVED',
        },
      });
    }
    const circleOf = /^\/groups\/([0-9a-f]{24})\/(.+)$/.exec(path);
    if (circleOf) {
      const group = state.groups.find((g) => g.id === circleOf[1]);
      if (!group) return error(route, 404, 'RESOURCE_NOT_FOUND');
      if (circleOf[2] === 'snapshot') {
        state.snapshots.push(group.id);
        return json({
          snapshotId: '11111111-1111-4111-8111-111111111111',
          serverTime: timestamp,
          group,
          tasks: group.id === groupId ? [task] : [],
          medications: [],
          doseLogs: [],
          truncated: false,
          members: [{ userId, name: 'Asha Kulkarni', role: group.role, version: 1 }],
        });
      }
      if (circleOf[2] === 'sync-status') return json({ membershipVersion: 1, revision: null });
      if (circleOf[2] === 'tasks' && method === 'GET')
        return json({ items: group.id === groupId ? [task] : [], nextCursor: null });
      if (circleOf[2] === 'emergency-notes' && method === 'POST') {
        state.notes.push(request.postDataJSON());
        return route.fulfill({
          status: 201,
          json: {
            id: '000000000000000000000031',
            groupId: group.id,
            entryType: 'EMERGENCY_NOTE',
            title: 'Coordination note',
            sourceType: 'EMERGENCY_NOTE',
            referenceId: '000000000000000000000032',
            occurredAt: timestamp,
          },
        });
      }
      if (method === 'GET') return page0();
    }
    if (path === '/tasks/' + taskId) return json(task);
    if (path.startsWith('/tasks/')) return error(route, 404, 'RESOURCE_NOT_FOUND');
    if (path === '/notifications') return json({ items: state.notifications, nextCursor: null });
    if (path === '/notifications/unread-count')
      return json({
        count: state.notifications.filter((n) => n.state === 'UNREAD').length,
        capped: false,
      });
    if (/^\/notifications\/[0-9a-f]{24}\/read$/.test(path)) {
      state.notifications = state.notifications.map((n) => ({ ...n, state: 'READ' }));
      return json({ ...notification, state: 'READ', version: 2 });
    }
    if (path === '/privacy-requests') return page0();
    if (path === '/account/notification-preferences')
      return json({
        emailEnabled: false,
        emailScope: 'ALL',
        allUpdates: false,
        emailDeliverable: false,
      });
    if (path === '/auth/mfa/recovery-codes') return json({ remaining: 0, createdAt: timestamp });
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
}
async function fillSignIn(page) {
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
}
/** Signs in from the plain address and waits for the first circle's Overview. */
async function workspace(page, state) {
  await mock(page, state);
  await page.goto('/');
  await fillSignIn(page);
  await expect(page.getByRole('heading', { name: 'Care overview' })).toBeVisible();
}
const nav = (page, name) =>
  page
    .getByRole('navigation', { name: 'Care workspace' })
    .getByRole('button', { name, exact: true });
const title = (page, name) => page.getByRole('heading', { level: 1, name, exact: true });
const switcher = (page) => page.getByRole('button', { name: /^Select care recipient/ });
const hash = (page) => new URL(page.url()).hash;
const at = (page, address) => expect.poll(() => hash(page)).toBe(address);
const home = '#/c/' + groupId;
/** Follows an address in the open app, the way a link or the address bar does. */
const follow = (page, address) =>
  page.evaluate((to) => {
    globalThis.location.hash = to;
  }, address);

const facts = (page) =>
  page
    .evaluate(() => ({
      hash: globalThis.location.hash,
      state: JSON.stringify(globalThis.history.state),
      length: globalThis.history.length,
      marker: globalThis.__marker ?? null,
      nav: globalThis.performance.getEntriesByType('navigation')[0]?.type,
      h1: globalThis.document.querySelector('main h1')?.textContent ?? null,
      kept: globalThis.sessionStorage.getItem('diag'),
    }))
    .catch((e) => ({ error: String(e).slice(0, 160) }));
const say = async (page, info, label) => {
  const f = await facts(page);
  console.log('DIAG ' + info.project.name + ' | ' + label + ' | ' + JSON.stringify(f));
};
const mark = (page, value) =>
  page.evaluate((v) => {
    globalThis.__marker = v;
    globalThis.sessionStorage.setItem('diag', v);
  }, value);
const attempt = async (info, label, action) => {
  try {
    await action();
    console.log('DIAG ' + info.project.name + ' | ' + label + ' | ok');
  } catch (e) {
    console.log(
      'DIAG ' + info.project.name + ' | ' + label + ' | FAILED ' + String(e).slice(0, 200),
    );
  }
};

test('A: push, back, forward, reload, back', async ({ page }, info) => {
  const state = newState();
  await workspace(page, state);
  await nav(page, 'Handovers').click();
  await nav(page, 'Timeline').click();
  await at(page, home + '/timeline');
  await mark(page, 'm1');
  await say(page, info, 'A1 after two pushes');
  await page.goBack();
  await page.waitForTimeout(400);
  await say(page, info, 'A2 after back');
  await page.goForward();
  await page.waitForTimeout(400);
  await say(page, info, 'A3 after forward');
  await attempt(info, 'A4 page.reload', () => page.reload({ timeout: 8000 }));
  await page.waitForTimeout(1500);
  await say(page, info, 'A5 after reload');
  await attempt(info, 'A6 goBack', () => page.goBack({ timeout: 8000 }));
  await page.waitForTimeout(1500);
  await say(page, info, 'A7 after back following reload');
});

test('B: push then reload, no traversal', async ({ page }, info) => {
  const state = newState();
  await workspace(page, state);
  await nav(page, 'Handovers').click();
  await at(page, home + '/handovers');
  await mark(page, 'm1');
  await say(page, info, 'B1 after push');
  await attempt(info, 'B2 page.reload', () => page.reload({ timeout: 8000 }));
  await page.waitForTimeout(1500);
  await say(page, info, 'B3 after reload');
  await attempt(info, 'B4 goBack', () => page.goBack({ timeout: 8000 }));
  await page.waitForTimeout(1500);
  await say(page, info, 'B5 after back following reload');
});

test('C: traversal then location.reload() from the page', async ({ page }, info) => {
  const state = newState();
  await workspace(page, state);
  await nav(page, 'Handovers').click();
  await nav(page, 'Timeline').click();
  await at(page, home + '/timeline');
  await page.goBack();
  await page.waitForTimeout(400);
  await mark(page, 'm1');
  await say(page, info, 'C1 after back');
  await attempt(info, 'C2 location.reload', async () => {
    await page.evaluate(() => globalThis.location.reload());
    await page.waitForTimeout(3000);
  });
  await say(page, info, 'C3 after location.reload');
});

test('D: session gone, reload, what is on the entry', async ({ page }, info) => {
  const state = newState();
  await workspace(page, state);
  await nav(page, 'Timeline').click();
  await at(page, home + '/timeline');
  await mark(page, 'm1');
  state.session = false;
  await attempt(info, 'D1 page.reload', () => page.reload({ timeout: 8000 }));
  await page.waitForTimeout(2000);
  await say(page, info, 'D2 after reload without a session');
});

test('E: hash set by the page, then reload', async ({ page }, info) => {
  const state = newState();
  await workspace(page, state);
  await follow(page, '#/settings/notifications');
  await page.waitForTimeout(600);
  await mark(page, 'm1');
  await say(page, info, 'E1 after hash set');
  await attempt(info, 'E2 page.reload', () => page.reload({ timeout: 8000 }));
  await page.waitForTimeout(1500);
  await say(page, info, 'E3 after reload');
});

test('F: plain page with pushState only (no app), traversal, reload', async ({ page }, info) => {
  await page.goto('/favicon.ico').catch(() => {});
  await page.goto('/');
  await page.evaluate(() => {
    globalThis.history.replaceState({ n: 0 }, '', '#a');
    globalThis.history.pushState({ n: 1 }, '', '#b');
    globalThis.history.pushState({ n: 2 }, '', '#c');
  });
  await page.goBack();
  await page.waitForTimeout(300);
  await say(page, info, 'F1 raw after back');
  await attempt(info, 'F2 page.reload', () => page.reload({ timeout: 8000 }));
  await page.waitForTimeout(1000);
  await say(page, info, 'F3 raw after reload');
  await attempt(info, 'F4 goBack', () => page.goBack({ timeout: 8000 }));
  await page.waitForTimeout(1000);
  await say(page, info, 'F5 raw after back following reload');
});
