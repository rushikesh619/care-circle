import { expect, test } from '@playwright/test';
import {
  closeFilters,
  goTo,
  openFilters,
  openNotifications,
  openSection,
  openSettings,
  recordDose,
  reload,
  replaceRecoveryCodes,
} from './shell-actions.mjs';

function error(route, status, code) {
  return route.fulfill({
    status,
    json: { error: { code, message: code, details: {}, requestId: 'synthetic-qa' } },
  });
}

test.beforeEach(async ({ page }) => {
  // Fail closed: all API calls are intercepted. Never use the live Atlas-backed API.
  await page.route('**/api/v2/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v2/auth/refresh') return error(route, 401, 'SESSION_REVOKED');
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
});

test('signed-out layout does not mount the care workspace', async ({ page }) => {
  await expect(page.getByLabel('Email address')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Care workspace' })).toHaveCount(0);
  await expect(page.getByText('Synthetic staging • No real patient data')).toBeVisible();
  const overflow = await page.evaluate(
    () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth + 1,
  );
  expect(overflow).toBe(false);
});

test('each signed-out screen is reached by a link and shows only its own fields', async ({
  page,
}) => {
  // Sign in: two fields, and no rule under a password that already exists.
  await expect(page.getByLabel('Email address')).toBeVisible();
  await expect(page.getByLabel('Password')).toBeVisible();
  await expect(page.getByLabel('Your name')).toHaveCount(0);
  await expect(page.getByText('12 characters or more', { exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Create an account' }).click();
  const title = page.getByRole('heading', { name: 'Create your account' });
  await expect(title).toBeVisible();
  // A new screen is read from its title.
  await expect(title).toBeFocused();
  await expect(page.getByLabel('Your name')).toBeVisible();
  await expect(page.getByLabel('Password')).toHaveAccessibleDescription('12 characters or more');
  await expect(page.getByText(/Never enter real patient information/)).toBeVisible();

  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect(page.getByText(/Never enter real patient information/)).toHaveCount(0);

  // Someone who registered elsewhere, or reloaded long ago, can still enter a code.
  await page.getByRole('button', { name: 'Enter a verification code' }).click();
  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible();
  await expect(page.getByLabel('Email address')).toBeVisible();
  await expect(page.getByLabel('Password')).toBeVisible();
  await expect(page.getByLabel('Verification code')).toBeVisible();
  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
});

test('verification carries the registered password and keeps the code on mismatch', async ({
  page,
}) => {
  const bodies = [];
  await page.route('**/api/v2/auth/register', (route) => route.fulfill({ status: 202 }));
  await page.route('**/api/v2/auth/verify', (route) => {
    bodies.push(route.request().postDataJSON());
    return error(route, 401, 'INVALID_CREDENTIALS');
  });
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Your name').fill('Fictional Pilot');
  await page.getByLabel('Email address').fill('pilot@example.test');
  await page.getByLabel('Password').fill('fictional-pilot-password');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible();
  await expect(page.getByText(/verification code is on its way/)).toBeVisible();
  // Only the synthetic flow has an operator who can issue a code by hand.
  await expect(page.getByText(/ask the local development operator\.$/)).toBeVisible();
  // The address and the password typed a moment ago are kept, not asked for again.
  await expect(page.getByText('pilot@example.test', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Email address')).toHaveCount(0);
  await expect(page.getByLabel('Password')).toHaveCount(0);
  const code = page.getByLabel('Verification code');
  await code.fill('123 456');
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  // With the password carried over only the code can be wrong: the problem is at its field.
  await expect(code).toHaveAccessibleDescription(/^That code is not correct or has expired\./);
  await expect(code).toHaveAttribute('aria-invalid', 'true');
  await expect(code).toHaveValue('123456');
  expect(bodies).toEqual([
    { identifier: 'pilot@example.test', code: '123456', password: 'fictional-pilot-password' },
  ]);
  await expect(page.getByRole('navigation', { name: 'Care workspace' })).toHaveCount(0);
});

test('a reload while a code is awaited returns to the verify step', async ({ page }) => {
  const bodies = [];
  await page.route('**/api/v2/auth/register', (route) => route.fulfill({ status: 202 }));
  await page.route('**/api/v2/auth/verify', (route) => {
    bodies.push(route.request().postDataJSON());
    return error(route, 401, 'INVALID_CREDENTIALS');
  });
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Your name').fill('Fictional Pilot');
  await page.getByLabel('Email address').fill('pilot@example.test');
  await page.getByLabel('Password').fill('fictional-pilot-password');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible();
  await expect(page.getByLabel('Email address')).toHaveValue('pilot@example.test');
  await expect(page.getByLabel('Password')).toHaveValue('');
  await expect(page.getByRole('button', { name: /^Resend code in \d+s$/ })).toBeDisabled();
  await page.getByLabel('Password').fill('fictional-pilot-password');
  await page.getByLabel('Verification code').fill('111111');
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0].code).toBe('111111');
  // After a reload the password is not held, so a refusal may be about either: it is shown
  // above the fields.
  await expect(page.getByRole('alert')).toHaveText(/^That code or password is not correct/);
  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
});

test('resend code unlocks after 60 seconds and restarts the countdown', async ({ page }) => {
  await page.clock.install();
  const resends = [];
  await page.route('**/api/v2/auth/register', (route) => route.fulfill({ status: 202 }));
  await page.route('**/api/v2/auth/verify/resend', (route) => {
    resends.push(route.request().postDataJSON());
    return route.fulfill({ status: 202 });
  });
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Your name').fill('Fictional Pilot');
  await page.getByLabel('Email address').fill('pilot@example.test');
  await page.getByLabel('Password').fill('fictional-pilot-password');
  await page.getByRole('button', { name: 'Create account' }).click();
  const countdown = page.getByRole('button', { name: /^Resend code in \d+s$/ });
  await expect(countdown).toHaveText('Resend code in 60s');
  await expect(countdown).toBeDisabled();
  await page.clock.runFor(30_000);
  await expect(countdown).toHaveText('Resend code in 30s');
  await page.clock.runFor(30_000);
  const resend = page.getByRole('button', { name: 'Resend code', exact: true });
  await expect(resend).toBeEnabled();
  await resend.click();
  await expect(page.getByText(/a new code is on its way/)).toBeVisible();
  await expect(countdown).toHaveText('Resend code in 60s');
  expect(resends).toEqual([{ identifier: 'pilot@example.test' }]);
});

test('MFA challenge is shown only after login requests it', async ({ page }) => {
  await page.route('**/api/v2/auth/login', (route) => error(route, 401, 'MFA_REQUIRED'));
  await expect(page.getByLabel('Authenticator code')).toHaveCount(0);
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByLabel('Authenticator code')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm and sign in' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Care workspace' })).toHaveCount(0);
});

test('a complete code keeps the caret and the focus ring to its six boxes', async ({ page }) => {
  await page.route('**/api/v2/auth/login', (route) => error(route, 401, 'MFA_REQUIRED'));
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  const code = page.getByLabel('Authenticator code');
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await code.fill('');
    await code.pressSequentially('144478');
    const drawn = await code.evaluate((input) => {
      const frame = input.parentElement,
        style = globalThis.getComputedStyle(frame),
        size = (name) =>
          parseFloat(style.getPropertyValue(name)) *
          parseFloat(globalThis.getComputedStyle(globalThis.document.documentElement).fontSize);
      return {
        spare:
          frame.getBoundingClientRect().width - 6 * size('--code-box') - 5 * size('--code-gap'),
        ring: style.outlineStyle,
        inputRing: globalThis.getComputedStyle(input).outlineStyle,
        scrolled: input.scrollLeft + frame.scrollLeft,
        pageOverflow: globalThis.document.documentElement.scrollWidth - globalThis.innerWidth,
      };
    });
    // The ring ends with the sixth box.
    expect(Math.abs(drawn.spare)).toBeLessThan(1);
    expect(drawn).toMatchObject({
      ring: 'solid',
      inputRing: 'none',
      scrolled: 0,
    });
    expect(drawn.pageOverflow).toBeLessThanOrEqual(0);
    // No caret after the sixth digit; it is back when a digit is being corrected.
    const transparent = 'rgba(0, 0, 0, 0)';
    await expect(code).toHaveCSS('caret-color', transparent);
    await code.press('ArrowLeft');
    await expect(code).not.toHaveCSS('caret-color', transparent);
    await code.press('End');
    await expect(code).toHaveCSS('caret-color', transparent);
    await code.press('Backspace');
    await expect(code).not.toHaveCSS('caret-color', transparent);
  }
});

test('fixture entry can return to sign in without opening workspace', async ({ page }) => {
  await page.getByRole('button', { name: 'Use existing test fixture token' }).click();
  await expect(page.getByRole('heading', { name: 'Open fixture session' })).toBeVisible();
  await expect(page.getByLabel('Fixture token')).toBeVisible();
  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
});

test('handover inbox presents reminder and escalation labels with priority', async ({ page }) => {
  const userId = '000000000000000000000001',
    groupId = '000000000000000000000002',
    timestamp = '2026-12-09T12:00:00Z';
  const token =
    'test.' +
    Buffer.from(
      JSON.stringify({ sub: userId, sid: userId, exp: Math.floor(Date.now() / 1000) + 900 }),
    ).toString('base64url') +
    '.test';
  const group = {
    id: groupId,
    version: 1,
    membershipVersion: 1,
    name: 'Synthetic QA circle',
    timezone: 'Asia/Kolkata',
    recipient: { name: 'Fictional recipient' },
    emergencyContacts: [],
    role: 'PRIMARY_ADMIN',
    updatedAt: timestamp,
  };
  const notifications = [
    ['TASK_SLA_ESCALATED', 'HIGH'],
    ['TASK_REMINDER_24H', 'NORMAL'],
    ['TASK_REMINDER_2H', 'NORMAL'],
    ['TASK_OVERDUE', 'HIGH'],
  ].map(([type, priority], i) => ({
    id: String(i + 3).padStart(24, '0'),
    groupId,
    version: 1,
    type,
    priority,
    state: 'UNREAD',
    createdAt: timestamp,
  }));
  const inboxQueries = [];
  await page.route('**/api/v2/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v2/auth/login')
      return route.fulfill({
        json: {
          accessToken: token,
          expiresIn: 900,
          user: { id: userId, name: 'QA user', timezone: 'Asia/Kolkata', mfaEnabled: true },
        },
      });
    if (path === '/api/v2/groups')
      return route.fulfill({ json: { items: [group], nextCursor: null } });
    if (path === '/api/v2/groups/' + groupId + '/snapshot')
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
    if (path === '/api/v2/notifications') {
      inboxQueries.push(new URL(route.request().url()).searchParams);
      return route.fulfill({ json: { items: notifications, nextCursor: null } });
    }
    return route.fallback();
  });
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await openNotifications(page);
  for (const name of [
    'Handover awaiting acceptance',
    'Handover reminder: 24-hour window',
    'Handover reminder: two-hour window',
    'Handover overdue',
  ]) {
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  }
  await expect(page.getByText('High priority · UNREAD', { exact: true })).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Mark as read' })).toHaveCount(4);
  // The page's first request (the bell's panel asks for ten) carries no sort or filter;
  // toolbar choices go to the API.
  const first = inboxQueries.find((q) => q.get('limit') === '30');
  expect(first.toString()).toBe('limit=30');
  await page.getByLabel('State').selectOption('UNREAD');
  await expect.poll(() => inboxQueries.at(-1)?.get('state')).toBe('UNREAD');
  await page.getByLabel('Sort by').selectOption('oldest');
  await expect.poll(() => inboxQueries.at(-1)?.get('sort')).toBe('oldest');
  expect(inboxQueries.at(-1)?.get('state')).toBe('UNREAD');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect.poll(() => inboxQueries.at(-1)?.toString()).toBe('limit=30');
});

test('inbox says who did what, counts unread and opens the handover', async ({ page }) => {
  const userId = '000000000000000000000001',
    groupId = '000000000000000000000002',
    taskId = '000000000000000000000003',
    timestamp = '2026-12-09T12:00:00Z';
  const token =
    'test.' +
    Buffer.from(
      JSON.stringify({ sub: userId, sid: userId, exp: Math.floor(Date.now() / 1000) + 900 }),
    ).toString('base64url') +
    '.test';
  const group = {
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
  const about = { sourceType: 'TASK', sourceId: taskId, sourceTitle: task.title };
  let notifications = [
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
  }));
  const readAll = [];
  await page.route('**/api/v2/**', async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname;
    if (path === '/api/v2/auth/login')
      return route.fulfill({
        json: {
          accessToken: token,
          expiresIn: 900,
          user: { id: userId, name: 'QA user', timezone: 'Asia/Kolkata', mfaEnabled: false },
        },
      });
    if (path === '/api/v2/groups')
      return route.fulfill({ json: { items: [group], nextCursor: null } });
    if (path === '/api/v2/groups/' + groupId + '/snapshot')
      return route.fulfill({
        json: {
          snapshotId: '11111111-1111-4111-8111-111111111111',
          serverTime: timestamp,
          group,
          tasks: [task],
          medications: [],
          doseLogs: [],
          truncated: false,
          members: [{ userId, name: 'QA user', role: 'FAMILY_MEMBER', version: 1 }],
        },
      });
    if (path === '/api/v2/notifications')
      return route.fulfill({ json: { items: notifications, nextCursor: null } });
    if (path === '/api/v2/notifications/unread-count')
      return route.fulfill({
        json: {
          count: notifications.filter((n) => n.state === 'UNREAD').length,
          capped: false,
        },
      });
    if (path === '/api/v2/notifications/read-all' && request.method() === 'POST') {
      const sourceId = url.searchParams.get('sourceId');
      readAll.push(sourceId);
      const before = notifications.filter((n) => n.state === 'UNREAD').length;
      notifications = notifications.map((n) =>
        !sourceId || n.sourceId === sourceId ? { ...n, state: 'READ' } : n,
      );
      return route.fulfill({
        json: { updated: before - notifications.filter((n) => n.state === 'UNREAD').length },
      });
    }
    if (path === '/api/v2/tasks/' + taskId) return route.fulfill({ json: task });
    if (path === '/api/v2/groups/' + groupId + '/tasks')
      return route.fulfill({ json: { items: [task], nextCursor: null } });
    return route.fallback();
  });
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  // The unread count sits on the header bell, as its description; the sidebar has no item.
  await expect(page.locator('.bell-badge')).toHaveText('3');
  await expect(page.locator('#bell-unread')).toHaveText('3 unread notifications');
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toHaveCount(0);
  await openNotifications(page);
  // Both updates on the handover share one entry; the dose reminder keeps its own.
  await expect(
    page.getByRole('heading', { name: 'Sunita accepted “Fictional clinic visit”', exact: true }),
  ).toBeVisible();
  await expect(page.getByText('1 earlier update', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Scheduled dose awaiting confirmation', exact: true }),
  ).toBeVisible();
  // Opening the entry marks that handover's updates read in one request and shows the handover.
  await page.getByRole('button', { name: 'Open handover' }).click();
  await expect(page.getByRole('heading', { name: 'From your notification' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Fictional clinic visit' })).toBeVisible();
  expect(readAll).toEqual([taskId]);
  await expect(page.locator('.bell-badge')).toHaveText('1');
  await page.getByRole('button', { name: 'Show all handovers' }).click();
  await expect(page.getByRole('heading', { name: 'From your notification' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Fictional clinic visit' })).toBeVisible();
  // "Mark all as read" clears what is left, and the badge disappears.
  await openNotifications(page);
  await page.getByRole('button', { name: 'Mark all as read' }).click();
  await expect.poll(() => readAll).toEqual([taskId, null]);
  await expect(page.locator('.bell-badge')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Mark all as read' })).toHaveCount(0);
});

test('caregivers have no relationship field in the roster, role dialog or invite dialog', async ({
  page,
}) => {
  const userId = '000000000000000000000001',
    groupId = '000000000000000000000002',
    timestamp = '2026-12-09T12:00:00Z';
  const token =
    'test.' +
    Buffer.from(
      JSON.stringify({ sub: userId, sid: userId, exp: Math.floor(Date.now() / 1000) + 900 }),
    ).toString('base64url') +
    '.test';
  const group = {
    id: groupId,
    version: 1,
    membershipVersion: 1,
    name: 'Synthetic QA circle',
    timezone: 'Asia/Kolkata',
    recipient: { name: 'Fictional recipient' },
    emergencyContacts: [],
    role: 'PRIMARY_ADMIN',
    updatedAt: timestamp,
  };
  const members = [
    { userId, name: 'QA admin', role: 'PRIMARY_ADMIN', relationLabel: 'Son', version: 1 },
    { userId: '0'.repeat(23) + '4', name: 'QA helper', role: 'CAREGIVER', version: 1 },
    {
      userId: '0'.repeat(23) + '5',
      name: 'QA sibling',
      role: 'FAMILY_MEMBER',
      relationLabel: 'Daughter',
      version: 1,
    },
  ];
  const invitePosts = [];
  await page.route('**/api/v2/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v2/auth/login')
      return route.fulfill({
        json: {
          accessToken: token,
          expiresIn: 900,
          user: { id: userId, name: 'QA admin', timezone: 'Asia/Kolkata', mfaEnabled: true },
        },
      });
    if (path === '/api/v2/groups')
      return route.fulfill({ json: { items: [group], nextCursor: null } });
    if (path === '/api/v2/groups/' + groupId + '/snapshot')
      return route.fulfill({
        json: {
          snapshotId: '11111111-1111-4111-8111-111111111111',
          serverTime: timestamp,
          group,
          tasks: [],
          medications: [],
          doseLogs: [],
          truncated: false,
          members,
        },
      });
    if (path === '/api/v2/groups/' + groupId + '/invites') {
      if (route.request().method() === 'POST') {
        invitePosts.push(route.request().postDataJSON());
        return error(route, 422, 'VALIDATION_FAILED');
      }
      return route.fulfill({ json: { items: [], nextCursor: null } });
    }
    if (path === '/api/v2/groups/' + groupId + '/redemptions')
      return route.fulfill({ json: { items: [], nextCursor: null } });
    return route.fallback();
  });
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await goTo(page, 'Team');
  const row = (name) => page.locator('.team-row', { hasText: name }).locator('.team-row-meta');
  await expect(row('QA helper')).toHaveText('Caregiver');
  await expect(row('QA sibling')).toContainText('Family member');
  await expect(row('QA sibling')).toContainText('Daughter');
  // Nothing is edited in the list itself.
  await expect(page.getByLabel('Relationship to recipient')).toHaveCount(0);

  // The role dialog asks for a relationship only for roles that have one.
  await page.getByRole('button', { name: 'Actions for QA sibling' }).click();
  await page.getByRole('menuitem', { name: 'Change role' }).click();
  const roleDialog = page.getByRole('dialog', { name: 'Change role: QA sibling' });
  await expect(roleDialog.getByLabel('Relationship to recipient')).toHaveValue('Daughter');
  await roleDialog.getByRole('radio', { name: /^Caregiver/ }).check();
  await expect(roleDialog.getByLabel('Relationship to recipient')).toHaveCount(0);
  await roleDialog.getByRole('radio', { name: /^Family member/ }).check();
  await roleDialog.getByRole('button', { name: 'Back' }).click();
  await expect(roleDialog).toHaveCount(0);

  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  const invite = page.getByRole('dialog', { name: 'Invite a member' });
  await expect(invite.getByLabel('Relationship to recipient')).toBeVisible();
  await invite.getByRole('radio', { name: /^Caregiver/ }).check();
  await expect(invite.getByLabel('Relationship to recipient')).toHaveCount(0);
  await invite.getByRole('radio', { name: /^Invite by email/ }).check();
  await invite.getByLabel('Test email addresses').fill('helper@example.test');
  await invite.getByRole('button', { name: 'Send invitation' }).click();
  await expect.poll(() => invitePosts.length).toBe(1);
  expect(invitePosts[0]).toEqual({
    role: 'CAREGIVER',
    maxUses: 1,
    emails: ['helper@example.test'],
  });
  // The refusal is shown inside the dialog, which stays open with what was typed.
  await expect(invite.getByRole('alert')).toContainText('Some details were not accepted');
  await expect(invite.getByLabel('Test email addresses')).toHaveValue('helper@example.test');
  await invite.getByRole('radio', { name: /^Family member/ }).check();
  await expect(invite.getByLabel('Relationship to recipient')).toBeVisible();
});

test('checklist ticks stay local across tabs until one Save request', async ({ page }) => {
  const userId = '000000000000000000000001',
    groupId = '000000000000000000000002',
    taskId = '000000000000000000000003',
    itemA = '00000000000000000000000a',
    itemB = '00000000000000000000000b',
    timestamp = '2026-12-09T12:00:00Z';
  const token =
    'test.' +
    Buffer.from(
      JSON.stringify({ sub: userId, sid: userId, exp: Math.floor(Date.now() / 1000) + 900 }),
    ).toString('base64url') +
    '.test';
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
  let task = {
    id: taskId,
    groupId,
    version: 3,
    assignmentVersion: 2,
    scheduleVersion: 1,
    createdBy: userId,
    type: 'ERRAND',
    title: 'Fictional pharmacy pickup',
    scheduledAt: timestamp,
    assigneeId: userId,
    assignmentStatus: 'ACCEPTED',
    executionStatus: 'NOT_STARTED',
    isOverdue: false,
    requiresDocumentUpload: false,
    prerequisiteDocIds: [],
    checklist: [
      { id: itemA, label: 'Collect fictional order', isDone: false, modifiedAt: timestamp },
      { id: itemB, label: 'Check fictional receipt', isDone: false, modifiedAt: timestamp },
    ],
    updatedAt: timestamp,
  };
  let serverTime = 0;
  const writes = [],
    listQueries = [];
  await page.route('**/api/v2/**', async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (path === '/api/v2/auth/login')
      return route.fulfill({
        json: {
          accessToken: token,
          expiresIn: 900,
          user: { id: userId, name: 'QA helper', timezone: 'Asia/Kolkata', mfaEnabled: false },
        },
      });
    if (path === '/api/v2/groups')
      return route.fulfill({ json: { items: [group], nextCursor: null } });
    if (path === '/api/v2/groups/' + groupId + '/snapshot')
      return route.fulfill({
        json: {
          snapshotId: '11111111-1111-4111-8111-111111111111',
          serverTime: new Date(Date.parse(timestamp) + serverTime * 1000).toISOString(),
          group,
          tasks: [task],
          medications: [],
          doseLogs: [],
          truncated: false,
          members: [{ userId, name: 'QA helper', role: 'CAREGIVER', version: 1 }],
        },
      });
    if (path === '/api/v2/groups/' + groupId + '/tasks') {
      listQueries.push(new URL(request.url()).searchParams);
      return route.fulfill({ json: { items: [task], nextCursor: null } });
    }
    if (request.method() !== 'GET' && path.startsWith('/api/v2/tasks/')) {
      writes.push({ path, ifMatch: request.headers()['if-match'], body: request.postDataJSON() });
      task = {
        ...task,
        version: 4,
        executionStatus: 'IN_PROGRESS',
        checklist: task.checklist.map((i) =>
          i.id === itemA ? { ...i, isDone: true, doneAt: timestamp, doneBy: userId } : i,
        ),
      };
      serverTime++;
      return route.fulfill({ json: task });
    }
    return route.fallback();
  });
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Handovers', exact: true }).click();
  await expect.poll(() => listQueries.length).toBeGreaterThan(0);
  expect(listQueries[0].get('sort')).toBe('newest');
  // On a phone the filters open in a sheet.
  await openFilters(page);
  await expect(page.getByLabel('Sort by')).toHaveValue('newest');
  await page.getByLabel('Type').selectOption('ERRAND');
  await expect.poll(() => listQueries.at(-1)?.get('type')).toBe('ERRAND');
  await expect(page.getByLabel('Assignee')).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect.poll(() => listQueries.at(-1)?.get('type')).toBe(null);
  await closeFilters(page);
  const first = page.getByRole('checkbox', { name: 'Collect fictional order' });
  await first.check();
  await expect(page.getByText('1 unsaved change')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Complete', exact: true })).toBeDisabled();
  expect(writes).toEqual([]);
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await page.getByRole('button', { name: 'Handovers', exact: true }).click();
  await expect(first).toBeChecked();
  await expect(page.getByText('1 unsaved change')).toBeVisible();
  expect(writes).toEqual([]);
  await page.getByRole('button', { name: 'Save checklist' }).click();
  await expect(page.getByText('1 unsaved change')).toHaveCount(0);
  await expect(first).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Check fictional receipt' })).not.toBeChecked();
  expect(writes).toHaveLength(1);
  expect(writes[0].path).toBe('/api/v2/tasks/' + taskId + '/checklist');
  expect(writes[0].ifMatch).toBe('"3"');
  expect(writes[0].body).toMatchObject({
    assignmentVersion: 2,
    items: [{ id: itemA, isDone: true }],
  });
  await expect(page.getByRole('button', { name: 'Complete', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Complete', exact: true }).click();
  await expect(page.getByLabel(/receipt IDs/i)).toHaveCount(0);
  await expect(page.getByText(/None attached\. Use Upload completion evidence/)).toBeVisible();
  await page.getByLabel('Outcome summary').fill('Fictional pickup finished on time.');
  await page.getByLabel('Reason for incomplete checklist').fill('Fictional receipt not issued.');
  await page.getByRole('button', { name: 'Confirm completion' }).click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1].path).toBe('/api/v2/tasks/' + taskId + '/complete');
  expect(writes[1].body).toEqual({
    assignmentVersion: 2,
    summaryNote: 'Fictional pickup finished on time.',
    uploadedDocIds: [],
    incompleteChecklistReason: 'Fictional receipt not issued.',
  });
});

test('synthetic password reset returns to sign in without opening a session', async ({ page }) => {
  await page.route('**/api/v2/auth/password-reset/**', (route) => route.fulfill({ status: 204 }));
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByRole('button', { name: 'Request reset code' }).click();
  await expect(page.getByRole('heading', { name: 'Confirm password reset' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Resend code in \d+s$/ })).toBeDisabled();
  await page.getByLabel('Reset code').fill('123456');
  await page.getByLabel('New password').fill('fictional-new-password');
  await page.getByRole('button', { name: 'Reset password', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect(page.getByText(/Password reset complete/)).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Care workspace' })).toHaveCount(0);
});

test('authorized vault preview draws raster content and fails closed on access denial', async ({
  page,
}) => {
  const userId = '000000000000000000000001',
    groupId = '000000000000000000000002',
    docId = '000000000000000000000003',
    timestamp = '2026-12-09T12:00:00Z';
  const token =
    'test.' +
    Buffer.from(
      JSON.stringify({ sub: userId, sid: userId, exp: Math.floor(Date.now() / 1000) + 900 }),
    ).toString('base64url') +
    '.test';
  const group = {
    id: groupId,
    version: 1,
    membershipVersion: 1,
    name: 'Synthetic QA circle',
    timezone: 'Asia/Kolkata',
    recipient: { name: 'Fictional recipient' },
    emergencyContacts: [],
    role: 'PRIMARY_ADMIN',
    updatedAt: timestamp,
  };
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOs7lnAwMDAwMDAxAADAB3VAau5NBHJAAAAAElFTkSuQmCC',
    'base64',
  );
  const record = {
    id: docId,
    groupId,
    version: 1,
    title: 'Synthetic test image',
    category: 'OTHER',
    documentDate: '2026-12-09',
    mimeType: 'image/png',
    sizeBytes: image.length,
    sharedWithCaregivers: false,
    uploadedBy: userId,
    isArchived: false,
    createdAt: timestamp,
  };
  let denied = false;
  await page.route('**/api/v2/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v2/auth/login')
      return route.fulfill({
        json: {
          accessToken: token,
          expiresIn: 900,
          user: { id: userId, name: 'QA user', timezone: 'Asia/Kolkata', mfaEnabled: true },
        },
      });
    if (path === '/api/v2/groups')
      return route.fulfill({ json: { items: [group], nextCursor: null } });
    if (path === '/api/v2/groups/' + groupId + '/snapshot')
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
    if (path === '/api/v2/groups/' + groupId + '/documents')
      return route.fulfill({ json: { items: [record], nextCursor: null } });
    if (path === '/api/v2/documents/' + docId + '/content')
      return denied
        ? error(route, 404, 'RESOURCE_NOT_FOUND')
        : route.fulfill({ contentType: 'image/png', body: image });
    return route.fallback();
  });
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Vault', exact: true }).click();
  await page.getByRole('button', { name: 'Preview image', exact: true }).click();
  const canvas = page.getByRole('img', { name: 'Preview of the selected document' });
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute('width', '3');
  await page.getByRole('button', { name: 'Close preview', exact: true }).click();
  await expect(canvas).toHaveCount(0);
  denied = true;
  await page.getByRole('button', { name: 'Preview image', exact: true }).click();
  await expect(page.getByText(/Preview unavailable/)).toBeVisible();
  await expect(canvas).toHaveCount(0);
});

test('changed opaque sync revision refreshes the authorized workspace', async ({ page }) => {
  const userId = '000000000000000000000001',
    groupId = '000000000000000000000002',
    timestamp = '2026-12-09T12:00:00Z';
  const token =
    'test.' +
    Buffer.from(
      JSON.stringify({ sub: userId, sid: userId, exp: Math.floor(Date.now() / 1000) + 900 }),
    ).toString('base64url') +
    '.test';
  const group = {
    id: groupId,
    version: 1,
    membershipVersion: 1,
    name: 'Synthetic QA circle',
    timezone: 'Asia/Kolkata',
    recipient: { name: 'Fictional recipient' },
    emergencyContacts: [],
    role: 'PRIMARY_ADMIN',
    updatedAt: timestamp,
  };
  let revision = null;
  let snapshots = 0;
  await page.route('**/api/v2/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v2/auth/login')
      return route.fulfill({
        json: {
          accessToken: token,
          expiresIn: 900,
          user: { id: userId, name: 'QA user', timezone: 'Asia/Kolkata', mfaEnabled: true },
        },
      });
    if (path === '/api/v2/groups/' + groupId + '/sync-status')
      return route.fulfill({ json: { revision, membershipVersion: 1 } });
    if (path === '/api/v2/groups')
      return route.fulfill({ json: { items: [group], nextCursor: null } });
    if (path === '/api/v2/groups/' + groupId + '/snapshot') {
      snapshots++;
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
    }
    return route.fallback();
  });
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await expect.poll(() => snapshots, { timeout: 15000 }).toBeGreaterThanOrEqual(2);
  const before = snapshots;
  revision = '22222222-2222-4222-8222-222222222222';
  group.recipient.name = 'Updated fictional recipient';
  group.version++;
  await expect.poll(() => snapshots, { timeout: 15000 }).toBeGreaterThan(before);
  await expect(page.getByRole('heading', { name: 'Updated fictional recipient' })).toBeVisible();
});

test('account email notification settings load, explain delivery and save one PUT', async ({
  page,
}) => {
  const userId = '000000000000000000000001',
    groupId = '000000000000000000000002',
    timestamp = '2026-12-09T12:00:00Z';
  const token =
    'test.' +
    Buffer.from(
      JSON.stringify({ sub: userId, sid: userId, exp: Math.floor(Date.now() / 1000) + 900 }),
    ).toString('base64url') +
    '.test';
  const group = {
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
  let prefs = { emailEnabled: false, emailScope: 'ALL', emailDeliverable: false };
  const puts = [];
  await page.route('**/api/v2/**', async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (path === '/api/v2/auth/login')
      return route.fulfill({
        json: {
          accessToken: token,
          expiresIn: 900,
          user: { id: userId, name: 'QA user', timezone: 'Asia/Kolkata', mfaEnabled: false },
        },
      });
    if (path === '/api/v2/groups')
      return route.fulfill({ json: { items: [group], nextCursor: null } });
    if (path === '/api/v2/groups/' + groupId + '/snapshot')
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
    if (path === '/api/v2/privacy-requests')
      return route.fulfill({ json: { items: [], nextCursor: null } });
    if (path === '/api/v2/account/notification-preferences') {
      if (request.method() === 'PUT') {
        puts.push(request.postDataJSON());
        prefs = { ...request.postDataJSON(), emailDeliverable: false };
      }
      return route.fulfill({ json: prefs });
    }
    return route.fallback();
  });
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await openSettings(page, 'Notification settings');
  const card = page.locator('article', {
    has: page.getByRole('heading', { name: 'Email notifications' }),
  });
  await expect(card.getByRole('note')).toContainText('Email cannot reach this account yet');
  const save = card.getByRole('button', { name: 'Save email settings' });
  await expect(save).toBeDisabled();
  await expect(card.getByLabel('Which notifications')).toBeDisabled();
  await card.getByLabel('Email me about new notifications').check();
  await card.getByLabel('Which notifications').selectOption('HIGH_PRIORITY');
  await save.click();
  await expect(card.getByRole('status')).toHaveText('Email notifications are on.');
  expect(puts).toEqual([{ emailEnabled: true, emailScope: 'HIGH_PRIORITY' }]);
  await expect(save).toBeDisabled();
});

test('recovery code can replace the authenticator code at sign-in', async ({ page }) => {
  const bodies = [];
  await page.route('**/api/v2/auth/login', (route) => {
    bodies.push(route.request().postDataJSON());
    return error(route, 401, 'MFA_REQUIRED');
  });
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByLabel('Authenticator code')).toBeVisible();
  await page.getByRole('button', { name: 'Lost your phone? Use a recovery code' }).click();
  await page.getByLabel('Recovery code').fill('AAAA-BBBB-CCCC');
  await page.getByRole('button', { name: 'Confirm and sign in' }).click();
  await expect(page.getByText('That recovery code was not accepted')).toBeVisible();
  expect(bodies.at(-1)).toEqual({
    identifier: 'qa@example.test',
    password: 'fictional-qa-password',
    recoveryCode: 'AAAA-BBBB-CCCC',
  });
  await page.getByRole('button', { name: 'Use my authenticator app instead' }).click();
  await expect(page.getByLabel('Authenticator code')).toBeVisible();
});

test('account security: rename, recovery codes, password change and deletion request', async ({
  page,
}) => {
  const userId = '000000000000000000000001',
    groupId = '000000000000000000000002',
    timestamp = '2026-12-09T12:00:00Z';
  const tokenFor = (n) =>
    'test.' +
    Buffer.from(
      JSON.stringify({ sub: userId, sid: userId, n, exp: Math.floor(Date.now() / 1000) + 900 }),
    ).toString('base64url') +
    '.test';
  const group = {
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
  const user = { id: userId, name: 'QA user', timezone: 'Asia/Kolkata', mfaEnabled: true };
  const codes = Array.from({ length: 10 }, (_, i) => 'AAAA-BBBB-CC' + 'ABCDEFGHIJ'[i] + 'A');
  const calls = [];
  let deletion = null;
  await page.route('**/api/v2/**', async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname,
      method = request.method();
    if (method !== 'GET') calls.push([method, path, request.postDataJSON?.() ?? null]);
    if (path === '/api/v2/auth/login')
      return route.fulfill({ json: { accessToken: tokenFor(1), expiresIn: 900, user } });
    if (path === '/api/v2/groups')
      return route.fulfill({ json: { items: [group], nextCursor: null } });
    if (path === '/api/v2/groups/' + groupId + '/snapshot')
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
    if (path === '/api/v2/account/notification-preferences')
      return route.fulfill({
        json: { emailEnabled: false, emailScope: 'ALL', emailDeliverable: false },
      });
    if (path === '/api/v2/account/profile')
      return route.fulfill({ json: { ...user, name: request.postDataJSON().name } });
    if (path === '/api/v2/auth/mfa/recovery-codes')
      return route.fulfill({
        json:
          method === 'POST'
            ? { codes, createdAt: timestamp }
            : { remaining: 2, createdAt: timestamp },
      });
    if (path === '/api/v2/auth/password') {
      if (request.postDataJSON().currentPassword !== 'old-fictional-password')
        return error(route, 422, 'CURRENT_PASSWORD_INCORRECT');
      return route.fulfill({ json: { accessToken: tokenFor(2), expiresIn: 900, user } });
    }
    if (path === '/api/v2/privacy-requests') {
      if (method === 'POST') {
        deletion = {
          id: '000000000000000000000009',
          version: 1,
          type: 'DELETE',
          status: 'PENDING',
          requestedAt: timestamp,
        };
        return route.fulfill({ status: 201, json: deletion });
      }
      return route.fulfill({ json: { items: deletion ? [deletion] : [], nextCursor: null } });
    }
    return route.fallback();
  });
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await openSettings(page);
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  const card = (name) => page.locator('article', { has: page.getByRole('heading', { name }) });

  const profile = card('Your name');
  await expect(profile.getByRole('button', { name: 'Save name' })).toBeDisabled();
  await profile.getByLabel('Display name').fill('Renamed QA user');
  await profile.getByRole('button', { name: 'Save name' }).click();
  await expect(profile.getByLabel('Display name')).toHaveValue('Renamed QA user');
  await expect(profile.getByRole('button', { name: 'Save name' })).toBeDisabled();

  // Choosing a section moves focus to its heading.
  await openSection(page, 'Account security');
  await expect(page.getByRole('heading', { name: 'Account security', exact: true })).toBeFocused();
  const mfa = card('Authenticator');
  await expect(mfa.getByRole('alert')).toContainText(
    '2 unused codes left. Generate a new set soon.',
  );
  // Declining the question keeps the current codes.
  await mfa.getByRole('button', { name: 'Generate new codes' }).click();
  const question = page.getByRole('dialog', { name: 'Generate new recovery codes?' });
  await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(question).toHaveCount(0);
  await expect(mfa.getByRole('button', { name: 'Generate new codes' })).toBeFocused();
  await replaceRecoveryCodes(page, mfa);
  await expect(mfa.getByText('They are shown only once')).toBeVisible();
  await expect(mfa.locator('.recovery-codes li')).toHaveCount(10);
  await mfa.getByRole('button', { name: 'I have saved them' }).click();
  await expect(mfa.getByText('10 unused codes left.')).toBeVisible();

  const password = card('Password');
  const change = password.getByRole('button', { name: 'Change password' });
  await password.getByLabel('Current password').fill('wrong-fictional-password');
  await password.getByLabel('New password (12 characters or more)').fill('new-fictional-password');
  await expect(change).toBeDisabled();
  await password.getByLabel('Repeat new password').fill('new-fictional-password');
  await change.click();
  await expect(page.getByText('The current password is not correct.')).toBeVisible();
  await password.getByLabel('Current password').fill('old-fictional-password');
  await change.click();
  await expect(password.getByRole('status')).toHaveText(
    'Password changed. Every other device has been signed out.',
  );

  await openSection(page, 'Privacy and data');
  const remove = card('Delete account');
  const request = remove.getByRole('button', { name: 'Request account deletion' });
  await expect(request).toBeDisabled();
  await remove.getByLabel('Type DELETE to confirm').fill('DELETE');
  await request.click();
  await expect(remove.getByRole('status')).toContainText('PENDING');
  await expect(card('Privacy requests').getByText('Request deletion · PENDING')).toBeVisible();

  expect(calls.map(([m, p]) => m + ' ' + p)).toEqual([
    'POST /api/v2/auth/login',
    'PATCH /api/v2/account/profile',
    'POST /api/v2/auth/mfa/recovery-codes',
    'POST /api/v2/auth/password',
    'POST /api/v2/auth/password',
    'POST /api/v2/privacy-requests',
  ]);
  expect(calls[1][2]).toEqual({ name: 'Renamed QA user' });
  expect(calls[4][2]).toEqual({
    currentPassword: 'old-fictional-password',
    newPassword: 'new-fictional-password',
  });
  expect(calls[5][2]).toEqual({ type: 'DELETE' });
});

test('recovery sign-in opens the replacement; the confirmation prompt takes a recovery code', async ({
  page,
}) => {
  const userId = '000000000000000000000001',
    groupId = '000000000000000000000002',
    timestamp = '2026-12-09T12:00:00Z';
  const token =
    'test.' +
    Buffer.from(
      JSON.stringify({ sub: userId, sid: userId, n: 1, exp: Math.floor(Date.now() / 1000) + 900 }),
    ).toString('base64url') +
    '.test';
  const group = {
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
  const user = { id: userId, name: 'QA user', timezone: 'Asia/Kolkata', mfaEnabled: true };
  const codes = Array.from({ length: 10 }, (_, i) => 'DDDD-EEEE-FF' + 'ABCDEFGHIJ'[i] + 'A');
  const calls = [];
  let confirmed = false;
  await page.route('**/api/v2/**', async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname,
      method = request.method();
    if (method !== 'GET') calls.push([method, path, request.postDataJSON?.() ?? null]);
    if (path === '/api/v2/auth/login') {
      if (!request.postDataJSON().recoveryCode) return error(route, 401, 'MFA_REQUIRED');
      return route.fulfill({ json: { accessToken: token, expiresIn: 900, user } });
    }
    if (path === '/api/v2/groups')
      return route.fulfill({ json: { items: [group], nextCursor: null } });
    if (path === '/api/v2/groups/' + groupId + '/snapshot')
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
    if (path === '/api/v2/account/notification-preferences')
      return route.fulfill({
        json: { emailEnabled: false, emailScope: 'ALL', emailDeliverable: false },
      });
    if (path === '/api/v2/privacy-requests')
      return route.fulfill({ json: { items: [], nextCursor: null } });
    if (path === '/api/v2/auth/mfa/step-up') {
      if (request.postDataJSON().recoveryCode !== 'AAAA-BBBB-CCCD')
        return error(route, 422, 'MFA_CODE_INVALID_OR_REUSED');
      confirmed = true;
      return route.fulfill({ status: 204 });
    }
    if (path === '/api/v2/auth/mfa/recovery-codes') {
      if (method === 'GET') return route.fulfill({ json: { remaining: 9, createdAt: timestamp } });
      // The recovery sign-in counts as confirmed; this stands in for the 10 minutes having passed.
      if (!confirmed) return error(route, 403, 'MFA_REQUIRED');
      return route.fulfill({ json: { codes, createdAt: timestamp } });
    }
    return route.fallback();
  });
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Lost your phone? Use a recovery code' }).click();
  await page.getByLabel('Recovery code').fill('AAAA-BBBB-CCCC');
  await page.getByRole('button', { name: 'Confirm and sign in' }).click();

  // The extra: Settings opens on Account security with "Replace authenticator" already started.
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Account security' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Replace your authenticator' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Authenticator', exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Start replacement' })).toBeVisible();
  await page.getByRole('button', { name: 'Keep current authenticator' }).click();

  // The confirmation prompt offers the same recovery-code link as sign-in.
  await replaceRecoveryCodes(page);
  const prompt = page.getByRole('dialog', { name: 'Confirm your identity' });
  await expect(prompt.getByLabel('Authenticator code')).toBeVisible();
  await prompt.getByRole('button', { name: 'Lost your phone? Use a recovery code' }).click();
  await prompt.getByLabel('Recovery code').fill('AAAA-BBBB-CCCX');
  await prompt.getByRole('button', { name: 'Confirm and continue' }).click();
  await expect(prompt.getByRole('alert')).toHaveText(
    'That recovery code was not accepted. Check it, or use another unused code.',
  );
  await prompt.getByLabel('Recovery code').fill('AAAA-BBBB-CCCD');
  await prompt.getByRole('button', { name: 'Confirm and continue' }).click();
  await expect(prompt).toBeHidden();
  await expect(page.locator('.recovery-codes li')).toHaveCount(10);

  expect(calls.map(([m, p, b]) => m + ' ' + p + ' ' + JSON.stringify(b))).toEqual([
    'POST /api/v2/auth/login {"identifier":"qa@example.test","password":"fictional-qa-password"}',
    'POST /api/v2/auth/login {"identifier":"qa@example.test","password":"fictional-qa-password","recoveryCode":"AAAA-BBBB-CCCC"}',
    'POST /api/v2/auth/mfa/recovery-codes null',
    'POST /api/v2/auth/mfa/step-up {"recoveryCode":"AAAA-BBBB-CCCX"}',
    'POST /api/v2/auth/mfa/step-up {"recoveryCode":"AAAA-BBBB-CCCD"}',
    'POST /api/v2/auth/mfa/recovery-codes null',
  ]);
});

test('offline: last snapshot stays read-only with freshness; reconnect replaces it', async ({
  page,
  context,
}) => {
  const userId = '000000000000000000000001',
    otherId = '000000000000000000000003',
    groupId = '000000000000000000000002',
    timestamp = new Date().toISOString();
  const token =
    'test.' +
    Buffer.from(
      JSON.stringify({ sub: userId, sid: userId, n: 1, exp: Math.floor(Date.now() / 1000) + 900 }),
    ).toString('base64url') +
    '.test';
  const group = {
    id: groupId,
    version: 1,
    membershipVersion: 1,
    name: 'Synthetic QA circle',
    timezone: 'Asia/Kolkata',
    recipient: { name: 'Fictional recipient' },
    emergencyContacts: [],
    role: 'PRIMARY_ADMIN',
    updatedAt: timestamp,
  };
  const user = { id: userId, name: 'QA admin', timezone: 'Asia/Kolkata', mfaEnabled: true };
  const members = [
    { userId, name: 'QA admin', role: 'PRIMARY_ADMIN', relationLabel: 'Daughter', version: 1 },
    { userId: otherId, name: 'Fictional carer', role: 'CAREGIVER', version: 1 },
  ];
  const dose = {
    id: '000000000000000000000010',
    groupId,
    medicationId: '000000000000000000000011',
    version: 1,
    scheduleVersion: 1,
    doseType: 'SCHEDULED',
    scheduledAt: timestamp,
    status: 'SCHEDULED',
    reminderState: 'PENDING',
    medicationName: 'Fictional tablet',
    dosage: '1 tablet',
    instructions: 'With water',
  };
  let groupsServed = 0,
    snapshots = 0;
  await page.route('**/api/v2/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v2/auth/login')
      return route.fulfill({ json: { accessToken: token, expiresIn: 900, user } });
    if (path === '/api/v2/groups') {
      groupsServed++;
      return route.fulfill({ json: { items: [group], nextCursor: null } });
    }
    if (path === '/api/v2/groups/' + groupId + '/snapshot') {
      snapshots++;
      return route.fulfill({
        json: {
          snapshotId: '11111111-1111-4111-8111-111111111111',
          serverTime: timestamp,
          group,
          tasks: [],
          medications: [],
          doseLogs: [dose],
          truncated: false,
          members,
        },
      });
    }
    if (path === '/api/v2/groups/' + groupId + '/sync-status')
      return route.fulfill({ json: { membershipVersion: 1, revision: null } });
    return route.fallback();
  });
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();

  await context.setOffline(true);
  const banner = page.locator('.offline-banner');
  await expect(banner).toContainText('Offline · read-only');
  await expect(banner).toContainText('Last synced just now');
  await expect(page.getByText('Fictional recipient · Offline')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Fictional recipient' })).toBeVisible();
  // Today still shows the day from the last copy. A dose is recorded on Medications, where an
  // offline record is kept until it can be sent; the page's own links work like the menu.
  const medicines = page.getByRole('article', { name: 'Today’s medicines' });
  await expect(medicines.getByText('Next dose')).toBeVisible();
  await expect(medicines.getByText('Offline: record it on Medications.')).toBeVisible();
  await expect(medicines.getByRole('button', { name: 'Taken', exact: true })).toHaveCount(0);
  await expect(medicines.getByRole('button', { name: 'See all of today’s doses' })).toBeEnabled();

  await goTo(page, 'Team');
  await expect(page.getByText('Offline copy from')).toBeVisible();
  await expect(
    page.locator('.team-row', { hasText: 'QA admin' }).getByText('You', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('Fictional carer')).toBeVisible();
  await expect(page.getByRole('button', { name: /invite|remove|role|leave/i })).toHaveCount(0);

  await page.getByRole('button', { name: 'Medications', exact: true }).click();
  await expect(page.getByText('Fictional tablet')).toBeVisible();
  await expect(page.getByText('Last confirmed: Scheduled')).toBeVisible();
  // Since 4b an unresolved dose can be recorded offline (saved on the device until reconnect).
  await expect(page.getByRole('button', { name: 'Taken' })).toBeVisible();
  await expect(page.getByText('sent when you reconnect')).toBeVisible();

  await page.getByRole('button', { name: 'Vault', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Needs a connection' })).toBeVisible();

  const before = { groupsServed, snapshots };
  await context.setOffline(false);
  await expect(banner).toBeHidden();
  await expect(page.getByRole('button', { name: /^Select care recipient/ })).toBeVisible();
  expect(groupsServed).toBeGreaterThan(before.groupsServed);
  expect(snapshots).toBeGreaterThan(before.snapshots);
});

test('offline: a dropped connection the browser still calls online is detected and recovered', async ({
  page,
}) => {
  test.setTimeout(90000);
  const userId = '000000000000000000000001',
    groupId = '000000000000000000000002',
    timestamp = new Date().toISOString();
  const token =
    'test.' +
    Buffer.from(
      JSON.stringify({ sub: userId, sid: userId, n: 1, exp: Math.floor(Date.now() / 1000) + 900 }),
    ).toString('base64url') +
    '.test';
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
  const user = { id: userId, name: 'QA carer', timezone: 'Asia/Kolkata', mfaEnabled: false };
  // Wi-Fi stays connected (navigator.onLine stays true) but nothing reaches the server.
  let down = false,
    snapshots = 0;
  await page.route('**/health/live', (route) =>
    down
      ? route.abort('internetdisconnected')
      : route.fulfill({ json: { status: 'ok', stage: 'synthetic-qa' } }),
  );
  await page.route('**/api/v2/**', async (route) => {
    if (down) return route.abort('internetdisconnected');
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v2/auth/login')
      return route.fulfill({ json: { accessToken: token, expiresIn: 900, user } });
    if (path === '/api/v2/groups')
      return route.fulfill({ json: { items: [group], nextCursor: null } });
    if (path === '/api/v2/groups/' + groupId + '/snapshot') {
      snapshots++;
      return route.fulfill({
        json: {
          snapshotId: '11111111-1111-4111-8111-111111111111',
          serverTime: timestamp,
          group,
          tasks: [],
          medications: [],
          doseLogs: [],
          truncated: false,
          members: [{ userId, name: 'QA carer', role: 'CAREGIVER', version: 1 }],
        },
      });
    }
    if (path === '/api/v2/groups/' + groupId + '/sync-status')
      return route.fulfill({ json: { membershipVersion: 1, revision: null } });
    return route.fallback();
  });
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();

  down = true;
  // The 5-second sync check fails to reach the server: offline view, snapshot kept.
  const banner = page.locator('.offline-banner');
  await expect(banner).toContainText('Offline · read-only', { timeout: 20000 });
  expect(await page.evaluate(() => navigator.onLine)).toBe(true);
  await expect(page.getByRole('heading', { name: 'Workspace unavailable' })).toHaveCount(0);
  await goTo(page, 'Team');
  await expect(
    page.locator('.team-row', { hasText: 'QA carer' }).getByText('You', { exact: true }),
  ).toBeVisible();

  const before = snapshots;
  down = false;
  // The health check (every 10 seconds) sees the server again and the workspace reloads.
  await expect(banner).toBeHidden({ timeout: 25000 });
  await expect(page.getByRole('button', { name: /^Select care recipient/ })).toBeVisible();
  await expect.poll(() => snapshots).toBeGreaterThan(before);
});

test('Ovi branding and the rotating Care ring loading screen', async ({ page }) => {
  // Hold the session check so the loading screen stays up long enough to inspect.
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route('**/api/v2/auth/refresh', async (route) => {
    await held;
    return error(route, 401, 'SESSION_REVOKED');
  });
  await page.goto('/');
  const loader = page.getByRole('status').filter({ hasText: 'Checking your session…' });
  await expect(loader).toBeVisible();
  const ring = loader.locator('.ovi-loader-ring');
  await expect(ring).toHaveCount(1);
  expect(
    await ring.evaluate((el) => el.ownerDocument.defaultView.getComputedStyle(el).animationName),
  ).toBe('ovi-spin');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(
    await ring.evaluate((el) => el.ownerDocument.defaultView.getComputedStyle(el).animationName),
  ).toBe('none');
  release();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect(loader).toHaveCount(0);

  await expect(page).toHaveTitle('Ovi — Staging');
  await expect(page.locator('link[rel="icon"][type="image/svg+xml"]')).toHaveAttribute(
    'href',
    '/favicon.svg',
  );
  const brand = page.locator('.brand');
  await expect(brand.locator('strong')).toHaveText('ovi');
  await expect(brand.locator('img')).toHaveAttribute('src', '/ovi-mark.svg');
  await expect(page.getByText('Ovi · Synthetic staging foundation')).toBeVisible();
  const favicon = await page.request.get('/favicon.svg');
  expect(favicon.ok()).toBe(true);
});

// Phase 4b: offline dose queue (AC-07).
async function doseWorkspace(
  page,
  { ack, userId = '000000000000000000000001', signIn = true, shared = false } = {},
) {
  const groupId = '000000000000000000000002',
    doseId = '000000000000000000000010',
    timestamp = new Date().toISOString();
  const token =
    'test.' +
    Buffer.from(
      JSON.stringify({ sub: userId, sid: userId, n: 1, exp: Math.floor(Date.now() / 1000) + 900 }),
    ).toString('base64url') +
    '.test';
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
  const user = { id: userId, name: 'QA carer', timezone: 'Asia/Kolkata', mfaEnabled: false };
  const state = {
    dose: {
      id: doseId,
      groupId,
      medicationId: '000000000000000000000011',
      version: 1,
      scheduleVersion: 1,
      doseType: 'SCHEDULED',
      scheduledAt: timestamp,
      status: 'SCHEDULED',
      reminderState: 'PENDING',
      medicationName: 'Fictional tablet',
      dosage: '1 tablet',
      instructions: 'With water',
    },
    acks: [],
    // Phase 4c: the account lost access to the circle (AC-05).
    revoked: false,
  };
  const revokedError = (route) =>
    route.fulfill({
      status: 403,
      json: {
        error: {
          code: 'NOT_GROUP_MEMBER',
          message: 'NOT_GROUP_MEMBER',
          details: {},
          requestId: 'synthetic-qa',
        },
      },
    });
  await page.route('**/health/live', (route) =>
    route.fulfill({ json: { status: 'ok', stage: 'synthetic-qa' } }),
  );
  const api = async (route, fallback) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (path === '/api/v2/auth/login')
      return route.fulfill({ json: { accessToken: token, expiresIn: 900, user } });
    if (path === '/api/v2/auth/logout') return route.fulfill({ status: 204 });
    if (path === '/api/v2/groups')
      return route.fulfill({ json: { items: state.revoked ? [] : [group], nextCursor: null } });
    if (state.revoked && path.includes(groupId)) return revokedError(route);
    if (path === '/api/v2/groups/' + groupId + '/snapshot')
      return route.fulfill({
        json: {
          snapshotId: '11111111-1111-4111-8111-111111111111',
          serverTime: new Date().toISOString(),
          group,
          tasks: [],
          medications: [],
          doseLogs: [state.dose],
          truncated: false,
          members: [{ userId, name: 'QA carer', role: 'CAREGIVER', version: 1 }],
        },
      });
    if (path === '/api/v2/groups/' + groupId + '/sync-status')
      return route.fulfill({ json: { membershipVersion: 1, revision: null } });
    if (path === '/api/v2/groups/' + groupId + '/medication-logs')
      return route.fulfill({ json: { items: [state.dose], nextCursor: null } });
    if (path === '/api/v2/groups/' + groupId + '/medications')
      return route.fulfill({ json: { items: [], nextCursor: null } });
    if (path === '/api/v2/medication-logs/' + doseId + '/ack') {
      if (state.revoked) {
        state.acks.push({ revoked: true });
        return revokedError(route);
      }
      state.acks.push({
        key: request.headers()['idempotency-key'],
        match: request.headers()['if-match'],
        body: request.postDataJSON(),
      });
      if (ack) return ack(route, state);
      state.dose = {
        ...state.dose,
        version: 2,
        status: request.postDataJSON().status,
        actedBy: userId,
        actedAt: request.postDataJSON().actedAt,
      };
      return route.fulfill({ json: state.dose });
    }
    return fallback(route);
  };
  await page.route('**/api/v2/**', (route) => api(route, (r) => r.fallback()));
  // Shared: other tabs of this browser reach the same mocked server; anything else fails closed.
  if (shared) {
    await page
      .context()
      .route('**/health/live', (route) =>
        route.fulfill({ json: { status: 'ok', stage: 'synthetic-qa' } }),
      );
    await page
      .context()
      .route('**/api/v2/**', (route) => api(route, (r) => error(r, 503, 'DEPENDENCY_UNAVAILABLE')));
  }
  if (signIn) {
    await signInDoses(page);
    await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  }
  return state;
}
async function signInDoses(page) {
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
}
async function storedQueue(page) {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = globalThis.indexedDB.open('carecircle-dose-queue-v1');
        open.onerror = () => reject(new Error('open failed'));
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains('queue')) return resolve([]);
          const all = db.transaction('queue').objectStore('queue').getAll();
          all.onsuccess = () =>
            resolve(
              all.result.map((r) => ({
                owner: r.owner,
                plain: new TextDecoder().decode(r.ciphertext),
                keyExtractable: r.key.extractable,
              })),
            );
        };
      }),
  );
}

test('offline Taken is saved encrypted, shown as pending, never twice, and sent on reconnect', async ({
  page,
  context,
}) => {
  test.setTimeout(90000);
  const state = await doseWorkspace(page);
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Medications', exact: true }).click();
  await recordDose(page, 'Taken');

  const card = page.locator('article', { hasText: 'Fictional tablet' });
  await expect(card.getByText('Taken — pending sync')).toBeVisible();
  await expect(card.getByText('Last confirmed: Scheduled')).toBeVisible();
  // No second Taken/Skipped while the first is waiting (AC-07).
  await expect(card.getByRole('button', { name: 'Taken' })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Skipped' })).toHaveCount(0);
  const stored = await storedQueue(page);
  expect(stored).toHaveLength(1);
  expect(stored[0].plain).not.toContain('TAKEN');
  expect(stored[0].keyExtractable).toBe(false);

  // The header chip counts what is waiting; the card's button opens the Sync drawer.
  const chip = page.locator('.sync-chip');
  await expect(chip).toHaveText('Offline · 1 waiting');
  await card.getByRole('button', { name: 'Review in Sync' }).click();
  const drawer = page.getByRole('dialog', { name: 'Sync' });
  await expect(
    drawer.getByRole('heading', { name: 'Dose actions recorded offline' }),
  ).toBeVisible();
  const queued = drawer.getByRole('listitem').filter({ hasText: 'Fictional tablet: Taken' });
  await expect(queued).toContainText('Waiting to send');
  // Offline there is nothing to send to.
  await expect(drawer.getByRole('button', { name: 'Send now' })).toHaveCount(0);
  expect(state.acks).toHaveLength(0);

  await context.setOffline(false);
  await expect(page.getByText('1 offline dose action synced.')).toBeVisible({ timeout: 20000 });
  expect(state.acks).toHaveLength(1);
  expect(state.acks[0].match).toBe('"1"');
  expect(state.acks[0].key).toMatch(/^[0-9a-f-]{36}$/);
  expect(state.acks[0].body.status).toBe('TAKEN');
  await expect(drawer.getByRole('heading', { name: 'Dose actions recorded offline' })).toHaveCount(
    0,
  );
  await expect(drawer.getByText('Everything is saved.')).toBeVisible();
  await expect(chip).toHaveText('Saved');
  expect(await storedQueue(page)).toHaveLength(0);
  await drawer.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Medications', exact: true }).click();
  await expect(page.getByText('Taken — pending sync')).toHaveCount(0);
});

test('a refused offline action needs review, is not resent, and is discarded only on confirmation', async ({
  page,
  context,
}) => {
  test.setTimeout(90000);
  const state = await doseWorkspace(page, {
    ack: (route, s) => {
      s.dose = {
        ...s.dose,
        version: 2,
        status: 'TAKEN',
        actedBy: '000000000000000000000001',
        actedAt: s.dose.scheduledAt,
      };
      return route.fulfill({
        status: 409,
        json: {
          error: {
            code: 'DOSE_ALREADY_RESOLVED',
            message: 'DOSE_ALREADY_RESOLVED',
            details: {},
            requestId: 'synthetic-qa',
          },
        },
      });
    },
  });
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Medications', exact: true }).click();
  await recordDose(page, 'Skipped', { reason: 'Felt unwell' });
  await expect(page.getByText('Skipped — pending sync')).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByText('1 offline dose action needs review in Sync.')).toBeVisible({
    timeout: 20000,
  });
  expect(state.acks).toHaveLength(1);
  expect(state.acks[0].body).toMatchObject({ status: 'SKIPPED', skipReason: 'Felt unwell' });
  const card = page.locator('article', { hasText: 'Fictional tablet' }).first();
  await expect(card.getByText('Skipped — needs review')).toBeVisible();
  await expect(card.getByText('Someone already recorded this dose.')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Taken' })).toHaveCount(0);

  // The chip in the header says the person is needed, and opens the drawer.
  await page.getByRole('button', { name: 'Sync: Needs you' }).click();
  const drawer = page.getByRole('dialog', { name: 'Sync' });
  await expect(drawer.getByRole('status').first()).toHaveText('1 change needs you.');
  await expect(drawer.getByRole('button', { name: 'Send now' })).toHaveCount(0);
  const refused = drawer.getByRole('listitem').filter({ hasText: 'Fictional tablet: Skipped' });
  await expect(refused).toContainText('Needs you');
  await expect(refused).toContainText('Someone already recorded this dose.');
  // The canonical record is shown next to the refused action (Phase 4c).
  await expect(drawer.locator('.current-record')).toHaveText(
    /^Current record: Taken at .+ by QA carer\.$/,
  );
  // Discarding asks first, in a dialog of the app, and says what it does and does not do.
  await refused.getByRole('button', { name: 'Discard: Fictional tablet: Skipped' }).click();
  const question = page.getByRole('dialog', { name: 'Discard this dose action?' });
  await expect(question).toContainText('It has not been sent.');
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(refused).toBeVisible();
  expect(await storedQueue(page)).toHaveLength(1);
  await refused.getByRole('button', { name: 'Discard: Fictional tablet: Skipped' }).click();
  await question.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(drawer.getByRole('heading', { name: 'Dose actions recorded offline' })).toHaveCount(
    0,
  );
  await expect(drawer.getByText('Everything is saved.')).toBeVisible();
  expect(await storedQueue(page)).toHaveLength(0);
  expect(state.acks).toHaveLength(1);
});

test('when the device cannot store the action, nothing is shown as recorded', async ({
  page,
  context,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'locks', { value: undefined });
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  const state = await doseWorkspace(page);
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Medications', exact: true }).click();
  // The dialog stays open and says why nothing was saved.
  const dialog = await recordDose(page, 'Taken');
  await expect(dialog.getByText(/Not saved on this device/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Back' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Taken — pending sync')).toHaveCount(0);
  await expect(page.getByText('Last confirmed: Scheduled')).toBeVisible();
  expect(state.acks).toHaveLength(0);
});

// Phase 4c: revoked purge (AC-05), account switch and two tabs.
test('after losing access, queued actions are removed unrecorded and the circle is cleared (AC-05)', async ({
  page,
  context,
}) => {
  test.setTimeout(90000);
  const state = await doseWorkspace(page);
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Medications', exact: true }).click();
  await recordDose(page, 'Taken');
  await expect(page.getByText('Taken — pending sync')).toBeVisible();
  expect(await storedQueue(page)).toHaveLength(1);

  // Removed from the circle while offline.
  state.revoked = true;
  await context.setOffline(false);
  await expect(
    page.getByText(
      '1 offline dose action was removed without being recorded: you no longer have access to that care circle.',
    ),
  ).toBeVisible({ timeout: 20000 });
  expect(await storedQueue(page)).toHaveLength(0);
  expect(state.acks).toEqual([{ revoked: true }]);
  // The revoked circle's records are gone; nothing of the dose is shown.
  await expect(page.getByText('Fictional tablet')).toHaveCount(0);
  await expect(page.getByText('Synthetic QA circle')).toHaveCount(0);
  // Nothing is left waiting or asking for the person, wherever the account lands.
  await expect(page.locator('.sync-chip.sync-waiting, .sync-chip.sync-attention')).toHaveCount(0);
});

test('another account never sends stored actions; the user deletes them or signs out', async ({
  page,
  context,
}) => {
  test.setTimeout(90000);
  // The first account records offline; the server is unavailable when it reconnects.
  const first = await doseWorkspace(page, {
    ack: (route) =>
      route.fulfill({
        status: 503,
        json: {
          error: {
            code: 'DEPENDENCY_UNAVAILABLE',
            message: 'x',
            details: {},
            requestId: 'synthetic-qa',
          },
        },
      }),
  });
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Medications', exact: true }).click();
  const answers = [];
  page.on('dialog', (d) => (answers.shift() ?? ((x) => x.dismiss()))(d));
  await recordDose(page, 'Taken');
  await expect(page.getByText('Taken — pending sync')).toBeVisible();
  await context.setOffline(false);
  await expect.poll(() => first.acks.length, { timeout: 20000 }).toBe(1);
  // A true reload: the next account must start on Overview, not on the page of this session
  // (see `reload` in shell-actions.mjs).
  await reload(page);
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();

  // A second account signs in on the same browser and cancels: it is signed out, the entry stays.
  const second = await doseWorkspace(page, { userId: '000000000000000000000003', signIn: false });
  let question = '';
  answers.push((d) => {
    question = d.message();
    return d.dismiss();
  });
  await signInDoses(page);
  await expect(
    page.getByText('Signed out. The other account can now sign in and send its offline actions.'),
  ).toBeVisible();
  expect(question).toMatch(/1 unsent offline dose action saved by another account/);
  expect(question).not.toContain('Fictional');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  expect(await storedQueue(page)).toHaveLength(1);

  // Signing in again and accepting deletes it; nothing was sent by the second account.
  answers.push((d) => d.accept());
  await signInDoses(page);
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await expect.poll(() => storedQueue(page)).toHaveLength(0);
  expect(second.acks).toHaveLength(0);
  await expect(page.getByText('Taken — pending sync')).toHaveCount(0);
});

test('two tabs share the queue: the other tab shows the pending action and only one sends it', async ({
  page,
  context,
}) => {
  test.setTimeout(120000);
  const state = await doseWorkspace(page, { shared: true });
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await signInDoses(other);
  await expect(other.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await other.getByRole('button', { name: 'Medications', exact: true }).click();

  await context.setOffline(true);
  await page.getByRole('button', { name: 'Medications', exact: true }).click();
  await recordDose(page, 'Taken');
  await expect(page.getByText('Taken — pending sync')).toBeVisible();
  // The second tab learns of it without a reload and offers no second Taken.
  await expect(other.getByText('Taken — pending sync')).toBeVisible();
  await expect(
    other
      .locator('article', { hasText: 'Fictional tablet' })
      .getByRole('button', { name: 'Taken' }),
  ).toHaveCount(0);

  await context.setOffline(false);
  await expect(page.getByText('Taken — pending sync')).toHaveCount(0, { timeout: 20000 });
  await expect(other.getByText('Taken — pending sync')).toHaveCount(0, { timeout: 20000 });
  expect(await storedQueue(page)).toHaveLength(0);
  // One send per key: a second tab may resend the same key at most (the server deduplicates).
  expect(new Set(state.acks.map((a) => a.key)).size).toBe(1);
  expect(state.acks.length).toBe(1);
});
