import { expect, test } from '@playwright/test';

// The Timeline page (UI/UX step 18): entries gathered under the day they happened, a note added
// in a dialog, filters behind a button on phones, three different empty lists, and no Audit
// trail card. Every API call is mocked.
function error(route, status, code) {
  return route.fulfill({
    status,
    json: { error: { code, message: code, details: {}, requestId: 'synthetic-qa' } },
  });
}
const id = (n) => String(n).padStart(24, '0');
const userId = id(1),
  groupId = id(2),
  zone = 'Asia/Kolkata',
  base = '/groups/' + groupId;
const token =
  'test.' +
  Buffer.from(
    JSON.stringify({ sub: userId, sid: userId, exp: Math.floor(Date.now() / 1000) + 900 }),
  ).toString('base64url') +
  '.test';
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const minute = 60_000,
  day = 86_400_000;
const entry = (n, entryType, title, occurredAt, over = {}) => ({
  id: id(n),
  groupId,
  entryType,
  title,
  sourceType: entryType.startsWith('TASK_')
    ? 'TASK'
    : entryType.startsWith('MEDICATION_')
      ? 'MEDICATION'
      : entryType.startsWith('DOCUMENT_')
        ? 'DOCUMENT'
        : entryType === 'EMERGENCY_NOTE'
          ? 'EMERGENCY_NOTE'
          : 'GROUP',
  referenceId: id(n + 500),
  occurredAt,
  ...over,
});
/** Today (two entries), yesterday and five days ago on the circle's clock, newest first. */
const history = () => [
  entry(31, 'TASK_COMPLETED', 'Cardiology appointment', ago(minute), {
    actorId: id(11),
    summary: 'Doctor asked for a repeat ECG in three months.',
  }),
  entry(32, 'EMERGENCY_NOTE', 'Coordination note', ago(2 * minute), {
    actorName: 'QA admin',
    actorId: userId,
    summary: 'Spare keys are with the neighbour in flat 4.',
  }),
  entry(33, 'MEDICATION_STARTED', 'Fictional tablet', ago(day), { actorId: id(99) }),
  // Recorded by nobody in particular.
  entry(34, 'DOCUMENT_UPLOADED', 'Lab report', ago(5 * day)),
  entry(35, 'MEMBER_JOINED', 'Asha joined', ago(5 * day + minute), { actorId: null }),
];
const circle = (over = {}) => ({
  role: 'PRIMARY_ADMIN',
  entries: history(),
  // Requests for the timeline, with their filters; and every other list that was asked for.
  asked: [],
  paths: [],
  notes: [],
  // The next timeline request is refused once.
  failNext: false,
  // While set, a timeline request is answered only after this promise settles.
  hold: null,
  ...over,
});

async function open(page, state) {
  const group = () => ({
    id: groupId,
    version: 1,
    membershipVersion: 1,
    name: 'Synthetic QA circle',
    timezone: zone,
    recipient: { name: 'Fictional recipient' },
    emergencyContacts: [],
    role: state.role,
    updatedAt: ago(0),
  });
  await page.route('**/api/v2/**', async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname.replace('/api/v2', ''),
      method = request.method();
    if (path === '/auth/refresh') return error(route, 401, 'SESSION_REVOKED');
    if (path === '/auth/login')
      return route.fulfill({
        json: {
          accessToken: token,
          expiresIn: 900,
          user: { id: userId, name: 'QA admin', timezone: zone, mfaEnabled: true },
        },
      });
    if (path === '/groups' && method === 'GET')
      return route.fulfill({ json: { items: [group()], nextCursor: null } });
    if (path === base + '/snapshot')
      return route.fulfill({
        json: {
          snapshotId: '11111111-1111-4111-8111-111111111111',
          serverTime: ago(0),
          group: group(),
          tasks: [],
          medications: [],
          doseLogs: [],
          truncated: false,
          members: [
            { userId, name: 'QA admin', role: state.role, version: 1 },
            {
              userId: id(11),
              name: 'Asha',
              role: 'FAMILY_MEMBER',
              relationLabel: 'Daughter',
              version: 1,
            },
          ],
        },
      });
    if (path === '/notifications/unread-count') return route.fulfill({ json: { count: 0 } });
    if (path === base + '/timeline' && method === 'GET') {
      const type = url.searchParams.get('entryType') ?? '',
        sort = url.searchParams.get('sort') ?? '';
      state.asked.push({ type, sort, from: url.searchParams.get('from') });
      if (state.failNext) {
        state.failNext = false;
        return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
      }
      if (state.hold) await state.hold;
      const items = state.entries.filter((e) => !type || e.entryType === type);
      return route.fulfill({
        json: { items: sort === 'oldest' ? [...items].reverse() : items, nextCursor: null },
      });
    }
    if (path === base + '/emergency-notes' && method === 'POST') {
      const body = request.postDataJSON();
      state.notes.push(body);
      const made = entry(60 + state.notes.length, 'EMERGENCY_NOTE', 'Coordination note', ago(0), {
        actorId: userId,
        actorName: 'QA admin',
        summary: body.text,
      });
      state.entries = [made, ...state.entries];
      return route.fulfill({ status: 201, json: made });
    }
    if (method === 'GET' && path.startsWith(base + '/')) {
      state.paths.push(path.replace(base, ''));
      return route.fulfill({ json: { items: [], nextCursor: null } });
    }
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
  await page.goto('/');
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Care overview' })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Care workspace' })
    .getByRole('button', { name: 'Timeline', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Care timeline' })).toBeVisible();
}
const days = (page) => page.locator('.timeline-day');
const card = (page, title) => page.locator('.timeline-event', { hasText: title });
const filters = (page) => page.getByRole('group', { name: 'Filter and sort the care timeline' });
/** The activity type chips; always on the page. */
const activity = (page) => page.getByRole('group', { name: 'Activity type' });
const chip = (page, name) => activity(page).getByRole('button', { name, exact: true });
/** On a phone the filters are behind a button; on a wide screen they are always there. */
async function showFilters(page) {
  const toggle = page.getByRole('button', { name: /^Filters/ });
  if ((await toggle.isVisible()) && (await toggle.getAttribute('aria-expanded')) === 'false')
    await toggle.click();
  await expect(filters(page)).toBeVisible();
}
const noOverflow = (page) =>
  expect
    .poll(() =>
      page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1,
      ),
    )
    .toBe(true);
/** A day on the circle's clock as a date field takes it ("2026-12-25"); -2 is two days back. */
function circleDay(days) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(Date.now() + days * day);
  const part = (type) => parts.find((p) => p.type === type).value;
  return part('year') + '-' + part('month') + '-' + part('day');
}
/** A day five days back, as the page heads it, on the circle's clock. */
function fullDate(daysBack) {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: zone })
    .format(Date.now() - daysBack * day)
    .split('-')
    .map(Number);
  // Put together from its parts: Node and the browsers do not agree on the comma.
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).formatToParts(Date.UTC(y, m - 1, d));
  const part = (type) => parts.find((p) => p.type === type).value;
  return part('weekday') + ', ' + part('day') + ' ' + part('month') + ' ' + part('year');
}

test('entries are gathered under the day they happened, with the time on each card', async ({
  page,
}) => {
  const state = circle();
  await open(page, state);
  await expect(days(page).getByRole('heading', { level: 3 })).toHaveText([
    'Today',
    'Yesterday',
    fullDate(5),
  ]);
  await expect(days(page).nth(0).locator('.timeline-event')).toHaveCount(2);
  await expect(days(page).nth(2).locator('.timeline-event')).toHaveCount(2);

  // A card: what happened, to what, who recorded it, and the time; the day is the heading.
  const visit = card(page, 'Cardiology appointment');
  await expect(visit.locator('.timeline-category')).toHaveText('Handover completed');
  await expect(visit.getByRole('heading', { level: 4 })).toHaveText('Cardiology appointment');
  await expect(visit.locator('.timeline-actor')).toHaveText('Recorded by Asha');
  await expect(visit.locator('time')).toHaveText(
    /^\d{1,2}:\d{2} [ap]m · (just now|\d+ minutes? ago)$/,
  );
  await expect(visit).toContainText('Outcome summary');
  // Before today the card shows the time alone.
  await expect(card(page, 'Fictional tablet').locator('time')).toHaveText(/^\d{1,2}:\d{2} [ap]m$/);
  // Someone who has left the circle is "A member"; where nobody is named the line is left out.
  await expect(card(page, 'Fictional tablet').locator('.timeline-actor')).toHaveText(
    'Recorded by A member',
  );
  await expect(card(page, 'Lab report').locator('.timeline-actor')).toHaveCount(0);
  await expect(card(page, 'Asha joined').locator('.timeline-actor')).toHaveCount(0);
  await expect(page.getByText('Not recorded')).toHaveCount(0);
  // Each family has its own marker.
  for (const [title, family] of [
    ['Cardiology appointment', 'handover'],
    ['Spare keys', 'note'],
    ['Fictional tablet', 'medicine'],
    ['Lab report', 'document'],
    ['Asha joined', 'people'],
  ])
    await expect(card(page, title)).toHaveClass(new RegExp('timeline-' + family));
  // A note is its text: the card does not repeat "note" as a title above it.
  const spareKeys = card(page, 'Spare keys');
  await expect(spareKeys.locator('.timeline-category')).toHaveText('Coordination note');
  await expect(spareKeys.getByRole('heading')).toHaveCount(0);
  await expect(spareKeys.locator('.timeline-actor')).toHaveText('Recorded by QA admin');
  await noOverflow(page);

  // The Audit trail card is gone, and its list is not asked for.
  await expect(page.getByRole('heading', { name: 'Audit trail' })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Filter and sort the audit trail' })).toHaveCount(0);
  expect(state.paths.filter((p) => p.includes('audit'))).toEqual([]);

  // Oldest first keeps the days together, the other way round.
  await showFilters(page);
  await filters(page).getByLabel('Sort by').selectOption('oldest');
  await expect(days(page).getByRole('heading', { level: 3 })).toHaveText([
    fullDate(5),
    'Yesterday',
    'Today',
  ]);
});

test('a new circle, a filter with no match and a failed load each say something different', async ({
  page,
}) => {
  const state = circle({ entries: [] });
  await open(page, state);
  await expect(page.getByText('Nothing has happened yet.')).toBeVisible();
  await expect(page.getByText(/Completed handovers, medicine changes/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add the first note' })).toBeVisible();
  await expect(page.getByText('Nothing matches these filters.')).toHaveCount(0);

  // A filter that leaves nothing says so, and offers the way back.
  await chip(page, 'Medicine stopped').click();
  await expect(page.getByText('Nothing matches these filters.')).toBeVisible();
  await expect(page.getByText('Nothing has happened yet.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show everything' }).click();
  await expect(chip(page, 'All activity')).toHaveAttribute('aria-pressed', 'true');
  await expect(chip(page, 'Medicine stopped')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText('Nothing has happened yet.')).toBeVisible();

  // A list that could not be loaded is not called empty.
  state.failNext = true;
  await page
    .getByRole('navigation', { name: 'Care workspace' })
    .getByRole('button', { name: 'Team', exact: true })
    .click();
  await page
    .getByRole('navigation', { name: 'Care workspace' })
    .getByRole('button', { name: 'Timeline', exact: true })
    .click();
  await expect(page.getByText('The timeline could not be loaded.')).toBeVisible();
  await expect(page.getByText('Nothing has happened yet.')).toHaveCount(0);
  state.entries = history();
  await page.locator('.empty-state').getByRole('button', { name: 'Try again' }).click();
  await expect(days(page)).toHaveCount(3);
  await expect(page.getByText('The timeline could not be loaded.')).toHaveCount(0);
});

test('entries stay on screen while another filter loads, and placeholders show on first load', async ({
  page,
}) => {
  const state = circle();
  let release;
  state.hold = new Promise((resolve) => {
    release = resolve;
  });
  await open(page, state);
  // First load: placeholders, not the word "Loading" in a box, and no empty message.
  const placeholders = page.locator('.skeleton-list');
  await expect(placeholders).toBeVisible();
  await expect(placeholders).toContainText('Loading the care timeline…');
  await expect(page.getByText('Nothing has happened yet.')).toHaveCount(0);
  release();
  await expect(days(page)).toHaveCount(3);
  await expect(placeholders).toHaveCount(0);

  state.hold = new Promise((resolve) => {
    release = resolve;
  });
  await chip(page, 'Handover completed').click();
  // Until the answer arrives the previous entries are still there, dimmed.
  await expect(page.locator('.timeline-days')).toHaveClass(/refreshing/);
  await expect(page.locator('.timeline-event')).toHaveCount(5);
  release();
  await expect(page.locator('.timeline-event')).toHaveCount(1);
  await expect(page.locator('.timeline-days')).not.toHaveClass(/refreshing/);
  expect(state.asked.at(-1).type).toBe('TASK_COMPLETED');
});

test('a note is added in a dialog that closes when it is saved and asks before discarding', async ({
  page,
}) => {
  const state = circle();
  await open(page, state);
  const add = page.getByRole('button', { name: 'Add a note', exact: true });
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Add a note to the timeline' });
  await expect(dialog.getByText(/Does not dispatch emergency services\./)).toBeVisible();
  const note = dialog.getByLabel('Note');
  await expect(note).toHaveAttribute('maxlength', '2000');
  await expect(dialog.getByText(/Up to 2,000 characters\./)).toBeVisible();
  // Nothing is pushed into the page: the list is still there behind the dialog.
  await expect(days(page)).toHaveCount(3);

  // Escape with something typed asks first.
  await note.fill('Physiotherapist comes on Tuesdays from next week.');
  await page.keyboard.press('Escape');
  const discard = page.getByRole('dialog', { name: 'Discard changes?' });
  await discard.getByRole('button', { name: 'Keep editing' }).click();
  await expect(note).toHaveValue('Physiotherapist comes on Tuesdays from next week.');
  await dialog.getByRole('button', { name: 'Save note' }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.notes).toEqual([{ text: 'Physiotherapist comes on Tuesdays from next week.' }]);
  // The note is at the top of today, and focus is back on the button.
  await expect(days(page).nth(0).locator('.timeline-event').first()).toContainText(
    'Physiotherapist comes on Tuesdays',
  );
  await expect(add).toBeFocused();
  await noOverflow(page);
});

test('a caregiver reads the timeline and cannot add a note', async ({ page }) => {
  await open(page, circle({ role: 'CAREGIVER' }));
  await expect(days(page)).toHaveCount(3);
  // (The "Coordination note" chip is a filter, not a way to write one.)
  await expect(page.getByRole('button', { name: /^Add (a|the first) note$/ })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Audit trail' })).toHaveCount(0);
});

test('the activity type is chosen with chips: one line on a phone, wrapped on a wide screen', async ({
  page,
}) => {
  const state = circle();
  await open(page, state);
  // Every kind of entry has a chip, after "All activity", which starts chosen.
  await expect(activity(page).getByRole('button')).toHaveText([
    'All activity',
    'Care circle created',
    'Member joined',
    'Member removed',
    'Handover completed',
    'Handover outcome corrected',
    'Document uploaded',
    'Medicine added',
    'Medicine updated',
    'Medicine stopped',
    'Coordination note',
  ]);
  await expect(chip(page, 'All activity')).toHaveAttribute('aria-pressed', 'true');
  // No drop-down list for it any more.
  await showFilters(page);
  await expect(filters(page).getByLabel('Activity type')).toHaveCount(0);

  // On a phone the chips are one line that is moved sideways; on a wide screen they wrap.
  const strip = await activity(page).evaluate((el) => ({
    sideways: el.scrollWidth > el.clientWidth + 1,
    rows: new Set([...el.children].map((c) => Math.round(c.getBoundingClientRect().top))).size,
  }));
  if (page.viewportSize().width <= 740) expect(strip).toEqual({ sideways: true, rows: 1 });
  else expect(strip.sideways).toBe(false);
  await noOverflow(page);

  // A chip narrows the list and says that it is chosen; it stays in sight once pressed.
  await chip(page, 'Coordination note').click();
  await expect(chip(page, 'Coordination note')).toHaveAttribute('aria-pressed', 'true');
  await expect(chip(page, 'Coordination note')).toBeInViewport();
  await expect(chip(page, 'All activity')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.timeline-event')).toHaveCount(1);
  expect(state.asked.at(-1).type).toBe('EMERGENCY_NOTE');
  // One kind at a time.
  await chip(page, 'Medicine added').click();
  await expect(chip(page, 'Coordination note')).toHaveAttribute('aria-pressed', 'false');
  await expect(card(page, 'Fictional tablet')).toBeVisible();
  await expect(page.locator('.timeline-event')).toHaveCount(1);
  // "All activity" shows everything again.
  await chip(page, 'All activity').click();
  await expect(page.locator('.timeline-event')).toHaveCount(5);
  expect(state.asked.at(-1).type).toBe('');
  // "Clear filters" beside the dates clears the chip too.
  await chip(page, 'Handover completed').click();
  await showFilters(page);
  await filters(page).getByRole('button', { name: 'Clear filters' }).click();
  await expect(chip(page, 'All activity')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.timeline-event')).toHaveCount(5);
});

test('sort and dates are always there on a wide screen and behind a counting button on a phone', async ({
  page,
}) => {
  const state = circle();
  await open(page, state);
  const toggle = page.getByRole('button', { name: /^Filters/ });
  const phone = page.viewportSize().width <= 740;
  if (!phone) {
    await expect(toggle).toBeHidden();
    await expect(filters(page)).toBeVisible();
    return;
  }
  // Folded away: the list starts right under the chips.
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(filters(page)).toBeHidden();
  // A chip is on the page, not behind the button, so the button does not count it.
  await chip(page, 'Handover completed').click();
  await expect(page.locator('.timeline-event')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Filters', exact: true })).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await filters(page).getByLabel('From', { exact: true }).fill(circleDay(-2));
  await expect(page.getByRole('button', { name: 'Filters (1)' })).toBeVisible();
  await expect.poll(() => state.asked.at(-1).from).not.toBeNull();
  // Folding them away again keeps the filters and the count.
  await page.getByRole('button', { name: 'Filters (1)' }).click();
  await expect(filters(page)).toBeHidden();
  await expect(chip(page, 'Handover completed')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.timeline-event')).toHaveCount(1);
  await noOverflow(page);
});
