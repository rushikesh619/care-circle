import { expect, test } from '@playwright/test';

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

test('registration and verification tabs expose their expected fields', async ({ page }) => {
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await expect(page.getByLabel('Display name')).toBeVisible();
  await page.getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible();
  await expect(page.getByLabel('Verification code')).toBeVisible();
  await expect(page.getByLabel('Password')).toBeVisible();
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
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await page.getByLabel('Display name').fill('Fictional Pilot');
  await page.getByLabel('Email address').fill('pilot@example.test');
  await page.getByLabel('Password').fill('fictional-pilot-password');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible();
  await expect(page.getByText(/verification code is on its way/)).toBeVisible();
  await expect(page.getByLabel('Password')).toHaveValue('fictional-pilot-password');
  await page.getByLabel('Verification code').fill('12345678');
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page.getByText('INVALID CREDENTIALS')).toBeVisible();
  expect(bodies).toEqual([
    { identifier: 'pilot@example.test', code: '12345678', password: 'fictional-pilot-password' },
  ]);
  await expect(page.getByRole('navigation', { name: 'Care workspace' })).toHaveCount(0);
});

test('resend code unlocks after 60 seconds and restarts the countdown', async ({ page }) => {
  await page.clock.install();
  const resends = [];
  await page.route('**/api/v2/auth/register', (route) => route.fulfill({ status: 202 }));
  await page.route('**/api/v2/auth/verify/resend', (route) => {
    resends.push(route.request().postDataJSON());
    return route.fulfill({ status: 202 });
  });
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await page.getByLabel('Display name').fill('Fictional Pilot');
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
  await expect(page.getByRole('heading', { name: 'Care overview' })).toBeVisible();
  await page.getByRole('button', { name: 'Notifications', exact: true }).click();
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
  // The default inbox request carries no sort or filter; toolbar choices go to the API.
  expect(inboxQueries[0].get('sort')).toBe(null);
  expect(inboxQueries[0].get('state')).toBe(null);
  await page.getByLabel('State').selectOption('UNREAD');
  await expect.poll(() => inboxQueries.at(-1)?.get('state')).toBe('UNREAD');
  await page.getByLabel('Sort by').selectOption('oldest');
  await expect.poll(() => inboxQueries.at(-1)?.get('sort')).toBe('oldest');
  expect(inboxQueries.at(-1)?.get('state')).toBe('UNREAD');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect.poll(() => inboxQueries.at(-1)?.toString()).toBe('limit=30');
});

test('caregivers have no relationship field in the roster, member editor or invite form', async ({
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
  await expect(page.getByRole('heading', { name: 'Care overview' })).toBeVisible();
  await page.getByRole('button', { name: 'Team', exact: true }).click();
  const roster = page.locator('.team-entry .member p');
  await expect(roster.filter({ hasText: /^Caregiver$/ })).toHaveCount(1);
  await expect(roster.filter({ hasText: /^Family member · Daughter$/ })).toHaveCount(1);
  await expect(page.getByLabel('Relationship to recipient')).toHaveCount(1);
  await expect(page.getByLabel('Relationship to recipient')).toHaveValue('Daughter');
  const invite = page.locator('article', {
    has: page.getByRole('heading', { name: 'Invite a member' }),
  });
  await expect(invite.getByLabel('Role')).toHaveValue('CAREGIVER');
  await expect(invite.getByLabel('Relationship to recipient')).toHaveCount(0);
  await invite.getByLabel('Intended test email').fill('helper@example.test');
  await invite.getByRole('button', { name: 'Create invitation' }).click();
  await expect.poll(() => invitePosts.length).toBe(1);
  expect(invitePosts[0]).toEqual({
    role: 'CAREGIVER',
    maxUses: 1,
    intendedIdentifier: 'helper@example.test',
  });
  await invite.getByLabel('Role').selectOption('FAMILY_MEMBER');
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
  await expect(page.getByLabel('Sort by')).toHaveValue('newest');
  await page.getByLabel('Type').selectOption('ERRAND');
  await expect.poll(() => listQueries.at(-1)?.get('type')).toBe('ERRAND');
  await expect(page.getByLabel('Assignee')).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect.poll(() => listQueries.at(-1)?.get('type')).toBe(null);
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
  await page.getByLabel('Reset code').fill('12345678');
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
  await expect(page.getByRole('heading', { name: 'Care overview' })).toBeVisible();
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
  await expect(page.getByRole('heading', { name: 'Care overview' })).toBeVisible();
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
  await expect(page.getByRole('heading', { name: 'Care overview' })).toBeVisible();
  await page.getByRole('button', { name: 'Account security' }).click();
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
