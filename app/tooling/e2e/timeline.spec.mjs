import { expect, test } from '@playwright/test';
import { closeFilters, goTo, openFilters } from './shell-actions.mjs';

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
  // Requests for one record by its id, and ids that can no longer be read.
  reads: [],
  gone: [],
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
    // One record by its id: what an entry's "Open" button reads.
    const one = /^\/(tasks|medications|documents)\/([a-f0-9]{24})(\/[a-z]+)?$/.exec(path);
    if (one && method === 'GET') {
      state.reads.push(path);
      if (one[3] === '/notes') return route.fulfill({ json: { items: [], nextCursor: null } });
      if (one[3] || state.gone.includes(one[2])) return error(route, 404, 'RESOURCE_NOT_FOUND');
      const common = { id: one[2], groupId, version: 1 };
      if (one[1] === 'tasks')
        return route.fulfill({
          json: {
            ...common,
            assignmentVersion: 1,
            scheduleVersion: 1,
            createdBy: userId,
            type: 'APPOINTMENT',
            title: 'Cardiology appointment',
            scheduledAt: ago(day),
            assigneeId: id(11),
            assignmentStatus: 'ACCEPTED',
            executionStatus: 'COMPLETED',
            isOverdue: false,
            requiresDocumentUpload: false,
            prerequisiteDocIds: [],
            checklist: [],
            updatedAt: ago(minute),
          },
        });
      if (one[1] === 'medications')
        return route.fulfill({
          json: {
            ...common,
            scheduleVersion: 1,
            timezone: zone,
            isActive: true,
            updatedAt: ago(day),
            name: 'Fictional tablet',
            dosage: '1 tablet',
            instructions: 'With water',
            source: 'Fictional clinician',
            startAt: ago(day),
            endAt: null,
            linkedPrescriptionDocId: null,
            frequencyType: 'FIXED_TIMES',
            fixedTimes: ['08:00', '21:00'],
          },
        });
      return route.fulfill({
        json: {
          ...common,
          title: 'Lab report',
          category: 'LAB_REPORT',
          documentDate: '2026-12-08',
          mimeType: 'application/pdf',
          sizeBytes: 655360,
          sharedWithCaregivers: false,
          uploadedBy: userId,
          isArchived: false,
          createdAt: ago(5 * day),
        },
      });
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
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await goTo(page, 'Timeline');
  await expect(page.getByRole('heading', { name: 'Care timeline' })).toBeVisible();
}
const days = (page) => page.locator('.timeline-day');
const card = (page, title) => page.locator('.timeline-event', { hasText: title });
const filters = (page) => page.getByRole('group', { name: 'Filter and sort the care timeline' });
/** On a phone the filters open in a sheet; on a wide screen they are always there. */
async function showFilters(page) {
  await openFilters(page);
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
  // Each kind of empty page has its own drawing, hidden from screen readers.
  const picture = page.locator('.empty-state svg.empty-picture');
  await expect(picture).toHaveAttribute('data-picture', 'timeline');
  await expect(picture).toHaveAttribute('aria-hidden', 'true');
  await expect(page.getByRole('button', { name: 'Add the first note' })).toBeVisible();
  await expect(page.getByText('Nothing matches these filters.')).toHaveCount(0);

  // A filter that leaves nothing says so, and offers the way back.
  await showFilters(page);
  await filters(page).getByLabel('Activity type').selectOption('MEDICATION_STOPPED');
  await expect(page.getByText('Nothing matches these filters.')).toBeVisible();
  await expect(page.getByText('Nothing has happened yet.')).toHaveCount(0);
  await expect(picture).toHaveAttribute('data-picture', 'no-match');
  await closeFilters(page);
  await page.getByRole('button', { name: 'Show everything' }).click();
  await expect(page.getByText('Nothing has happened yet.')).toBeVisible();
  await showFilters(page);
  await expect(filters(page).getByLabel('Activity type')).toHaveValue('');
  await closeFilters(page);

  // A list that could not be loaded is not called empty.
  state.failNext = true;
  await goTo(page, 'Team');
  await goTo(page, 'Timeline');
  await expect(page.getByText('The timeline could not be loaded.')).toBeVisible();
  await expect(page.getByText('Nothing has happened yet.')).toHaveCount(0);
  // A list that could not be loaded is drawn in amber, not the brand's "all is well" teal.
  await expect(picture).toHaveAttribute('data-picture', 'failed');
  await expect(picture).toHaveClass(/empty-picture-failed/);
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
  await showFilters(page);
  await filters(page).getByLabel('Activity type').selectOption('TASK_COMPLETED');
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
  await expect(page.getByRole('button', { name: /note/i })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Audit trail' })).toHaveCount(0);
});

test('filters are always there on a wide screen and open in a sheet on a phone', async ({
  page,
}) => {
  const state = circle();
  await open(page, state);
  const toggle = page.getByRole('button', { name: /^Filters/ });
  const phone = page.viewportSize().width <= 740;
  if (!phone) {
    await expect(toggle).toHaveCount(0);
    await expect(filters(page)).toBeVisible();
    return;
  }
  // The list starts right under the heading; the filters are one button.
  await expect(filters(page)).toHaveCount(0);
  await expect(toggle).toHaveAttribute('aria-haspopup', 'dialog');
  await toggle.click();
  const sheet = page.getByRole('dialog', { name: 'Filter the timeline' });
  await expect(sheet).toBeVisible();
  await sheet.getByLabel('Activity type').selectOption('EMERGENCY_NOTE');
  // The list behind follows the choice at once.
  await expect(page.locator('.timeline-event')).toHaveCount(1);
  // The browser's Back closes the sheet and stays on the page, with the filter kept.
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Care timeline' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Filters (1)' })).toBeVisible();
  await expect(page.locator('.timeline-event')).toHaveCount(1);
  await noOverflow(page);
});

const hash = (page) => new URL(page.url()).hash;
const title = (page, name) => page.getByRole('heading', { level: 1, name, exact: true });

test('an entry opens the record it is about; a note and a caregiver’s view have no dead ends', async ({
  page,
}) => {
  const state = circle();
  await open(page, state);
  // One button per entry, named with its entry so that two of a kind are told apart.
  await expect(card(page, 'Cardiology appointment').getByRole('button')).toHaveText([
    'Open handover',
  ]);
  await expect(
    card(page, 'Cardiology appointment').getByRole('button', {
      name: 'Open handover: Cardiology appointment',
    }),
  ).toBeVisible();
  await expect(card(page, 'Fictional tablet').getByRole('button')).toHaveText(['Open medicine']);
  await expect(card(page, 'Lab report').getByRole('button')).toHaveText(['Open document']);
  await expect(card(page, 'Asha joined').getByRole('button')).toHaveText(['Open Team']);
  // A note is its own record.
  await expect(card(page, 'Spare keys').getByRole('button')).toHaveCount(0);

  // The handover, on its own, with its own address; Back returns to the Timeline.
  await card(page, 'Cardiology appointment').getByRole('button').click();
  await expect(title(page, 'Handovers')).toBeVisible();
  await expect.poll(() => hash(page)).toBe('#/c/' + groupId + '/handovers/' + id(531));
  const handover = page.getByRole('region', { name: 'Handover opened from a link' });
  await expect(handover.getByRole('heading', { name: 'Cardiology appointment' })).toBeVisible();
  await page.goBack();
  await expect(title(page, 'Timeline')).toBeVisible();

  // The medicine: Medications opens on its Medicines view with the medicine set apart.
  await card(page, 'Fictional tablet').getByRole('button').click();
  await expect(title(page, 'Medications')).toBeVisible();
  await expect.poll(() => hash(page)).toBe('#/c/' + groupId + '/medications/' + id(533));
  const medicine = page.getByRole('region', { name: 'Medicine opened from a link' });
  await expect(medicine.getByRole('heading', { name: 'Fictional tablet' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Medicines', exact: true })).toBeVisible();
  // "Show all medicines" puts it away; the address is the page's again.
  await medicine.getByRole('button', { name: 'Show all medicines' }).click();
  await expect(medicine).toHaveCount(0);
  await expect.poll(() => hash(page)).toBe('#/c/' + groupId + '/medications');
  await goTo(page, 'Timeline');

  // The document: its card in the Vault. Its content is not read until Preview is pressed.
  await card(page, 'Lab report').getByRole('button').click();
  await expect(title(page, 'Vault')).toBeVisible();
  await expect.poll(() => hash(page)).toBe('#/c/' + groupId + '/vault/' + id(534));
  const document = page.getByRole('region', { name: 'Document opened from a link' });
  await expect(document.getByRole('heading', { name: 'Lab report' })).toBeVisible();
  await expect(document.getByRole('button', { name: 'Preview PDF' })).toBeVisible();
  expect(state.reads.filter((path) => path.endsWith('/content'))).toEqual([]);
  expect(state.reads).toContain('/documents/' + id(534));
  await page.goBack();
  await expect(title(page, 'Timeline')).toBeVisible();

  await card(page, 'Asha joined').getByRole('button').click();
  await expect(title(page, 'Team')).toBeVisible();
  await expect.poll(() => hash(page)).toBe('#/c/' + groupId + '/team');
});

test('a record’s address opens it as a link does, and one that is gone says so and is not kept', async ({
  page,
}) => {
  const state = circle();
  await open(page, state);
  // The address is enough: followed as a link, it opens Medications on that medicine.
  await page.evaluate(
    (to) => {
      globalThis.location.hash = to;
    },
    '#/c/' + groupId + '/medications/' + id(533),
  );
  await expect(title(page, 'Medications')).toBeVisible();
  const medicine = page.getByRole('region', { name: 'Medicine opened from a link' });
  await expect(medicine.getByRole('heading', { name: 'Fictional tablet' })).toBeVisible();
  // The same for a document.
  await page.evaluate(
    (to) => {
      globalThis.location.hash = to;
    },
    '#/c/' + groupId + '/vault/' + id(534),
  );
  await expect(
    page
      .getByRole('region', { name: 'Document opened from a link' })
      .getByRole('heading', { name: 'Lab report' }),
  ).toBeVisible();

  // A document that can no longer be read: said in words, and the page is left as the Vault.
  state.gone.push(id(534));
  await goTo(page, 'Timeline');
  await card(page, 'Lab report').getByRole('button').click();
  await expect(title(page, 'Vault')).toBeVisible();
  await expect(page.getByText('That document is no longer available to you.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Document opened from a link' })).toHaveCount(0);
  await expect.poll(() => hash(page)).toBe('#/c/' + groupId + '/vault');
});
