import { expect, test } from '@playwright/test';
import { goTo, openSection, openSettings, reload, signOut } from './shell-actions.mjs';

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

test('each page has an address; Back and Forward move between pages and circles', async ({
  page,
}) => {
  const state = newState();
  await workspace(page, state);
  await at(page, home + '/overview');
  await expect(page).toHaveTitle(/^Overview · Ovi/);

  await nav(page, 'Handovers').click();
  await at(page, home + '/handovers');
  await goTo(page, 'Timeline');
  await at(page, home + '/timeline');
  await expect(page).toHaveTitle(/^Timeline · Ovi/);
  // The title never carries the recipient's name: it stays in the browser's history.
  expect(await page.title()).not.toContain('Fictional recipient');

  await page.goBack();
  await expect(title(page, 'Handovers')).toBeVisible();
  await at(page, home + '/handovers');
  await expect(nav(page, 'Handovers')).toHaveAttribute('aria-current', 'page');
  // A page reached through the browser puts focus on its title.
  await expect(title(page, 'Handovers')).toBeFocused();
  await page.goBack();
  await expect(title(page, 'Care overview')).toBeVisible();
  await page.goForward();
  await page.goForward();
  await expect(title(page, 'Timeline')).toBeVisible();
  await at(page, home + '/timeline');

  // The Notifications page, opened from the bell, has an address too.
  await page.getByRole('button', { name: 'Recent notifications' }).click();
  await page
    .getByRole('dialog', { name: 'Recent notifications' })
    .getByRole('button', { name: 'See all notifications' })
    .click();
  await at(page, home + '/notifications');

  // Another care circle is another address; Back returns to the first circle.
  await switcher(page).click();
  await page.getByRole('menuitemradio', { name: /Second recipient/ }).click();
  await at(page, '#/c/' + otherGroupId + '/overview');
  await page.goBack();
  await at(page, home + '/notifications');
  await expect(title(page, 'Notifications')).toBeVisible();
});

test('a reload comes back to the page that was open, and the history is still there', async ({
  page,
}) => {
  const state = newState();
  await workspace(page, state);
  await nav(page, 'Handovers').click();
  await goTo(page, 'Timeline');
  await at(page, home + '/timeline');
  // Not to Overview, as it did before pages had addresses. (The reload comes before any Back
  // or Forward: see `reload` in shell-actions.mjs.)
  await reload(page);
  await expect(title(page, 'Timeline')).toBeVisible();
  await at(page, home + '/timeline');
  await expect(page).toHaveTitle(/^Timeline · Ovi/);
  // The pages visited before the reload are still behind it.
  await page.goBack();
  await expect(title(page, 'Handovers')).toBeVisible();
  await at(page, home + '/handovers');
  await page.goBack();
  await expect(title(page, 'Care overview')).toBeVisible();
  await page.goForward();
  await expect(title(page, 'Handovers')).toBeVisible();
});

test('a link opened signed out is kept through sign-in and opens its circle and page', async ({
  page,
}) => {
  const state = newState();
  await mock(page, state);
  const link = '#/c/' + otherGroupId + '/team';
  await page.goto('/' + link);
  await expect(page.getByLabel('Email address')).toBeVisible();
  // Signed out, the address is left as it is.
  expect(hash(page)).toBe(link);
  await fillSignIn(page);
  await expect(title(page, 'Team')).toBeVisible();
  await at(page, link);
  // The link's circle is opened directly: the first circle's records are not fetched on the way.
  expect(state.snapshots).toEqual([otherGroupId]);
  await expect(switcher(page)).toContainText('Second recipient');
});

test('a handover has an address of its own, from a link or from a notification', async ({
  page,
}) => {
  const state = newState();
  await workspace(page, state);
  await nav(page, 'Vault').click();
  await at(page, home + '/vault');

  // From a link: the handover is shown first, and the panel says where it came from.
  await follow(page, home + '/handovers/' + taskId);
  const linked = page.getByRole('region', { name: 'Handover opened from a link' });
  await expect(linked.getByRole('heading', { name: 'Opened from a link' })).toBeVisible();
  await expect(linked.getByText('Fictional clinic visit')).toBeVisible();
  await at(page, home + '/handovers/' + taskId);
  // "Show all handovers" is the list's address; Back returns to the handover.
  await linked.getByRole('button', { name: 'Show all handovers' }).click();
  await at(page, home + '/handovers');
  await expect(linked).toHaveCount(0);
  await page.goBack();
  await expect(linked).toBeVisible();
  await page.goBack();
  await expect(title(page, 'Vault')).toBeVisible();

  // From a notification: the same address, and the panel keeps its own heading.
  await page.getByRole('button', { name: 'Recent notifications' }).click();
  await page
    .getByRole('dialog', { name: 'Recent notifications' })
    .getByRole('button', { name: /Fictional clinic visit/ })
    .click();
  await expect(page.getByRole('heading', { name: 'From your notification' })).toBeVisible();
  await at(page, home + '/handovers/' + taskId);

  // A handover that cannot be read says so and is not left in the history: Back does not land
  // on it again.
  await goTo(page, 'Team');
  await follow(page, home + '/handovers/' + missingTaskId);
  await expect(page.getByText('That handover is no longer available to you.')).toBeVisible();
  await at(page, home + '/handovers');
  await page.goBack();
  await expect(title(page, 'Team')).toBeVisible();
  await at(page, home + '/team');
});

test('Settings sections and the create and join views have addresses', async ({ page }) => {
  const state = newState();
  await workspace(page, state);
  const sections = page.getByRole('navigation', { name: 'Settings sections' });
  // A link to a section opens it; a reload stays on it. (The reload comes before any Back:
  // see `reload` in shell-actions.mjs.) While the workspace is still loading, a link is
  // refused like any other move, so the test waits for the menu to be usable.
  await expect(nav(page, 'Overview')).toBeEnabled();
  await follow(page, '#/settings/notifications');
  await expect(
    sections.getByRole('button', { name: 'Notification settings', exact: true }),
  ).toHaveAttribute('aria-current', 'true');
  await reload(page);
  await expect(
    sections.getByRole('button', { name: 'Notification settings', exact: true }),
  ).toHaveAttribute('aria-current', 'true');
  await at(page, '#/settings/notifications');
  // The page behind Settings is not part of its address: after a reload it is Overview.
  await page.getByRole('button', { name: 'Back to workspace' }).click();
  await at(page, home + '/overview');

  await nav(page, 'Medications').click();
  await openSettings(page);
  await at(page, '#/settings/profile');
  await expect(page).toHaveTitle(/^Settings · Ovi/);
  await openSection(page, 'Account security');
  await at(page, '#/settings/security');
  await openSection(page, 'Privacy and data');
  await at(page, '#/settings/privacy');
  await page.goBack();
  await expect(
    sections.getByRole('button', { name: 'Account security', exact: true }),
  ).toHaveAttribute('aria-current', 'true');
  await page.goBack();
  await page.goBack();
  // Back from Settings is the page that was open before it.
  await expect(title(page, 'Medications')).toBeVisible();
  await at(page, home + '/medications');

  await switcher(page).click();
  await page.getByRole('menuitem', { name: 'Create a care circle' }).click();
  await at(page, '#/create');
  await page.goBack();
  await expect(title(page, 'Medications')).toBeVisible();
  await switcher(page).click();
  await page.getByRole('menuitem', { name: 'Join with an invitation' }).click();
  await at(page, '#/join');
  await expect(page.getByRole('heading', { name: 'Join a care circle' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Join a care circle' })).toHaveCount(0);
});

test('an address that names nothing, or a circle of another account, leaves the page where it is', async ({
  page,
}) => {
  const state = newState();
  await workspace(page, state);
  await goTo(page, 'Team');
  await at(page, home + '/team');
  for (const nothing of [
    '#/nowhere',
    '#/c/not-an-id/vault',
    '#/c/' + groupId + '/vault/x/y',
    '#x',
  ]) {
    await follow(page, nothing);
    await at(page, home + '/team');
    await expect(title(page, 'Team')).toBeVisible();
  }
  await follow(page, '#/c/' + foreignGroupId + '/vault');
  await expect(page.getByText('That care circle is not available to this account.')).toBeVisible();
  await at(page, home + '/team');
  expect(state.snapshots).toEqual([groupId]);
  // None of those is left in the history: Back is the page before Team.
  await page.goBack();
  await expect(title(page, 'Care overview')).toBeVisible();
});

test('a link to a circle of another account says so at sign-in and opens the first circle', async ({
  page,
}) => {
  const state = newState();
  await mock(page, state);
  await page.goto('/#/c/' + foreignGroupId + '/handovers');
  await fillSignIn(page);
  await expect(page.getByText('That care circle is not available to this account.')).toBeVisible();
  await expect(title(page, 'Care overview')).toBeVisible();
  await at(page, home + '/overview');
});

test('Back closes an open dialog first, asks before unsaved text is lost, and keeps the history', async ({
  page,
}) => {
  const state = newState();
  await workspace(page, state);
  await nav(page, 'Handovers').click();
  await goTo(page, 'Timeline');
  await at(page, home + '/timeline');
  await page.getByRole('button', { name: 'Add a note', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a note to the timeline' });
  await dialog.getByLabel('Note').fill('Physiotherapist comes on Tuesdays.');

  // Back is taken as "close": the page stays, and the dialog asks first.
  await page.goBack();
  const discard = page.getByRole('dialog', { name: 'Discard changes?' });
  await expect(discard).toBeVisible();
  await at(page, home + '/timeline');
  await expect(title(page, 'Timeline')).toBeVisible();
  await discard.getByRole('button', { name: 'Keep editing' }).click();
  await expect(dialog.getByLabel('Note')).toHaveValue('Physiotherapist comes on Tuesdays.');
  // Back again, and this time the text is let go.
  await page.goBack();
  await discard.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await at(page, home + '/timeline');
  expect(state.notes).toEqual([]);

  // Nothing was lost from the history: Back now goes to the page before.
  await page.goBack();
  await expect(title(page, 'Handovers')).toBeVisible();
  await at(page, home + '/handovers');
  await page.goForward();
  await expect(title(page, 'Timeline')).toBeVisible();

  // An empty dialog just closes.
  await page.getByRole('button', { name: 'Add a note', exact: true }).click();
  await expect(dialog).toBeVisible();
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(discard).toHaveCount(0);
  await at(page, home + '/timeline');
});

test('an accepted invitation opens the circle that was joined, not the one that was open', async ({
  page,
}) => {
  const state = newState();
  await workspace(page, state);
  await nav(page, 'Handovers').click();
  await switcher(page).click();
  await page.getByRole('menuitem', { name: 'Join with an invitation' }).click();
  await page.getByLabel('Invitation code').fill(inviteCode);
  await page.getByRole('button', { name: 'Join circle' }).click();
  // An invitation made for this person's address: a member at once, and that circle opens.
  await expect(page.getByText('Invitation accepted.', { exact: true })).toBeVisible();
  await expect(title(page, 'Care overview')).toBeVisible();
  await expect(switcher(page)).toContainText('Invited recipient');
  await at(page, '#/c/' + invitedGroupId + '/overview');
  expect(state.accepts).toEqual([{ token: inviteCode }]);
  // After joining only the new circle's records are fetched: the one that was open is not
  // loaded again on the way.
  expect(state.snapshots.slice(state.loadedBeforeJoining)).toEqual([invitedGroupId]);
  await expect(page.getByRole('heading', { name: 'Join a care circle' })).toHaveCount(0);
});

test('whoever signs in after a session ended starts on Overview, whatever page was open', async ({
  page,
}) => {
  const state = newState();
  await workspace(page, state);
  await goTo(page, 'Timeline');
  await at(page, home + '/timeline');
  // The session ends without a sign-out (withdrawn, or run out): the reload finds none.
  state.session = false;
  await reload(page);
  await expect(page.getByLabel('Email address')).toBeVisible();
  // The page's address does not outlast the session.
  await at(page, '');
  await fillSignIn(page);
  await expect(title(page, 'Care overview')).toBeVisible();
  await at(page, home + '/overview');
});

test('signing out takes the address away; the next sign-in starts on Overview', async ({
  page,
}) => {
  const state = newState();
  await workspace(page, state);
  await nav(page, 'Vault').click();
  await at(page, home + '/vault');
  await signOut(page);
  await expect(page.getByLabel('Email address')).toBeVisible();
  await at(page, '');
  await fillSignIn(page);
  await expect(title(page, 'Care overview')).toBeVisible();
  await at(page, home + '/overview');
});
