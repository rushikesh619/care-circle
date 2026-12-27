import { expect, test } from '@playwright/test';
import { closeFilters, openFilters } from './shell-actions.mjs';
import { onCanvas, pdfFile } from './pdf-fixture.mjs';

// Vault (UI/UX step 7): documents by the month they were added, a category filter and search as
// you type, one main action and a menu per document, the preview in a dialog, confirmations for
// sharing and archiving, and the upload in a side panel. Every API call and the storage upload
// are mocked; the mock keeps the documents in memory and applies each write. The PDF preview is
// drawn by the real bundled viewer from files built in pdf-fixture.mjs.

const me = '000000000000000000000001',
  groupId = '000000000000000000000002',
  asha = '000000000000000000000003',
  sunita = '000000000000000000000004',
  ravi = '000000000000000000000005',
  zone = 'Asia/Kolkata';
const id = (n) => String(n).padStart(24, '0');
const token =
  'test.' +
  Buffer.from(
    JSON.stringify({ sub: me, sid: me, exp: Math.floor(Date.now() / 1000) + 900 }),
  ).toString('base64url') +
  '.test';
// A 3 × 2 pixel PNG.
const image = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOs7lnAwMDAwMDAxAADAB3VAau5NBHJAAAAAElFTkSuQmCC',
  'base64',
);
const pdf = Buffer.from('%PDF-1.4\n% synthetic test file\n%%EOF\n');
// Two pages: a black block near the top of the first, a red block in the middle of the second.
const blackBlock = { rgb: [0, 0, 0], box: [100, 650, 200, 80] },
  redBlock = { rgb: [1, 0, 0], box: [300, 300, 200, 100] };
const twoPages = pdfFile([
  { text: 'Synthetic page 1', marks: [blackBlock] },
  { text: 'Synthetic page 2', marks: [redBlock] },
]);
const onePage = pdfFile([{ text: 'Synthetic single page', marks: [blackBlock] }]);
const lockedPdf = pdfFile([{ text: 'Synthetic locked page', marks: [] }], { locked: true });
const inBlack = onCanvas(200, 690),
  inRed = onCanvas(400, 350);
const todayInZone = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

const doc = (n, title, patch = {}) => ({
  id: id(n),
  groupId,
  version: 1,
  title,
  category: 'OTHER',
  documentDate: '2026-12-08',
  mimeType: 'application/pdf',
  sizeBytes: pdf.length,
  sharedWithCaregivers: false,
  uploadedBy: asha,
  isArchived: false,
  createdAt: '2026-12-09T06:30:00Z',
  ...patch,
});
const library = () => [
  doc(11, 'Blood test: report', { category: 'LAB_REPORT', sizeBytes: 655360 }),
  doc(12, 'Synthetic test image', {
    category: 'SCAN_IMAGING',
    mimeType: 'image/png',
    sizeBytes: image.length,
    sharedWithCaregivers: true,
    uploadedBy: me,
    createdAt: '2026-12-01T06:30:00Z',
  }),
  doc(13, 'Old prescription', {
    category: 'PRESCRIPTION',
    sizeBytes: 3 * 1024 * 1024,
    summary: 'Fictional summary',
    summaryProvenance: 'USER_ENTERED',
    createdAt: '2026-11-20T06:30:00Z',
  }),
  doc(14, 'Archived insurance letter', {
    category: 'INSURANCE',
    isArchived: true,
    archivedAt: '2026-12-05T06:30:00Z',
    purgeAfter: '2027-01-04T06:30:00Z',
    createdAt: '2026-10-02T06:30:00Z',
  }),
];

function newState(role, documents) {
  return {
    role,
    documents,
    // Handovers in the snapshot (a caregiver's upload must belong to one of theirs).
    tasks: [],
    writes: [],
    listQueries: [],
    contentReads: [],
    // Content served for a document id instead of the default image or placeholder PDF.
    files: {},
    storagePosts: 0,
    vaultEnabled: true,
    listFails: false,
    // The next write to a path ending with this is refused once.
    refuse: null,
  };
}

function error(route, status, code) {
  return route.fulfill({
    status,
    json: { error: { code, message: code, details: {}, requestId: 'synthetic-qa' } },
  });
}

async function workspace(page, state) {
  const group = {
    id: groupId,
    version: 1,
    membershipVersion: 1,
    name: 'Synthetic QA circle',
    timezone: zone,
    recipient: { name: 'Fictional recipient' },
    emergencyContacts: [],
    role: state.role,
    updatedAt: '2026-12-09T06:30:00Z',
  };
  const members = [
    { userId: me, name: 'QA user', role: state.role, version: 1 },
    { userId: asha, name: 'Asha Kulkarni', role: 'FAMILY_MEMBER', version: 1 },
    { userId: sunita, name: 'Sunita Pawar', role: 'CAREGIVER', version: 1 },
    { userId: ravi, name: 'Ravi Jadhav', role: 'CAREGIVER', version: 1 },
  ];
  const session = {
    id: id(800),
    version: 1,
    state: 'PENDING',
    expiresAt: '2099-01-01T00:00:00Z',
    uploadUrl: 'https://synthetic-qa-bucket.s3.ap-south-1.amazonaws.com/',
    formFields: { key: 'synthetic-qa-object' },
  };
  await page.route('https://synthetic-qa-bucket.s3.ap-south-1.amazonaws.com/**', (route) => {
    state.storagePosts++;
    return route.fulfill({ status: 204 });
  });
  await page.route('**/api/v2/**', async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname.replace('/api/v2', ''),
      method = request.method();
    const json = (body) => route.fulfill({ json: body });
    if (path === '/auth/refresh') return error(route, 401, 'SESSION_REVOKED');
    if (path === '/auth/login')
      return json({
        accessToken: token,
        expiresIn: 900,
        user: { id: me, name: 'QA user', timezone: zone, mfaEnabled: true },
      });
    if (path === '/groups') return json({ items: [group], nextCursor: null });
    if (path === '/groups/' + groupId + '/snapshot')
      return json({
        snapshotId: '11111111-1111-4111-8111-111111111111',
        serverTime: new Date().toISOString(),
        group,
        tasks: state.tasks,
        medications: [],
        doseLogs: [],
        truncated: false,
        members,
      });
    if (path === '/groups/' + groupId + '/sync-status')
      return json({ membershipVersion: 1, revision: null });
    if (path === '/notifications/unread-count') return json({ count: 0, capped: false });
    if (path === '/groups/' + groupId + '/vault-status')
      return json({ enabled: state.vaultEnabled, virusScanning: true });
    const one = /^\/documents\/([a-f0-9]{24})(\/[a-z]+)?$/.exec(path);
    const d = one ? state.documents.find((x) => x.id === one[1]) : null;
    if (method === 'GET') {
      if (path === '/groups/' + groupId + '/documents') {
        state.listQueries.push(Object.fromEntries(url.searchParams));
        if (state.listFails) return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
        const q = (url.searchParams.get('q') ?? '').toLowerCase(),
          category = url.searchParams.get('category'),
          archived = url.searchParams.get('archived') === 'true';
        const items = state.documents
          .filter(
            (x) =>
              // A caregiver is listed only what is shared with caregivers.
              (state.role !== 'CAREGIVER' || x.sharedWithCaregivers) &&
              x.isArchived === archived &&
              (!category || x.category === category) &&
              (!q || x.title.toLowerCase().includes(q)),
          )
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        if (url.searchParams.get('sort') === 'oldest') items.reverse();
        return json({ items, nextCursor: null });
      }
      if (d && one[2] === '/content') {
        state.contentReads.push(d.id);
        if (state.files[d.id])
          return route.fulfill({ contentType: d.mimeType, body: state.files[d.id] });
        return d.mimeType === 'image/png'
          ? route.fulfill({ contentType: 'image/png', body: image })
          : route.fulfill({ contentType: 'application/pdf', body: pdf });
      }
      if (path === '/upload-sessions/' + session.id) return json(session);
      return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
    }
    // Writes: recorded, optionally refused once, then applied to the documents in memory.
    const body = request.postData() ? request.postDataJSON() : null;
    state.writes.push({
      method,
      path,
      body,
      ifMatch: request.headers()['if-match'] ?? null,
      key: request.headers()['idempotency-key'] ?? null,
    });
    if (state.refuse && path.endsWith(state.refuse)) {
      state.refuse = null;
      return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
    }
    if (path === '/groups/' + groupId + '/documents/presign-upload') return json(session);
    if (path === '/upload-sessions/' + session.id + '/validate') {
      Object.assign(session, { state: 'VALIDATED', version: 2 });
      delete session.uploadUrl;
      delete session.formFields;
      return json(session);
    }
    if (path === '/groups/' + groupId + '/documents') {
      const created = doc(900 + state.documents.length, body.title, {
        category: body.category,
        documentDate: body.documentDate,
        mimeType: 'application/pdf',
        sharedWithCaregivers: body.sharedWithCaregivers,
        uploadedBy: me,
        createdAt: new Date().toISOString(),
        ...(body.summary
          ? { summary: body.summary, summaryProvenance: body.summaryProvenance }
          : {}),
      });
      state.documents = [created, ...state.documents];
      return route.fulfill({ status: 201, json: created });
    }
    if (!d) return error(route, 404, 'NOT_FOUND');
    d.version++;
    if (one[2] === '/sharing') d.sharedWithCaregivers = body.sharedWithCaregivers;
    else if (one[2] === '/restore') {
      d.isArchived = false;
      delete d.archivedAt;
      delete d.purgeAfter;
    } else if (method === 'DELETE')
      Object.assign(d, {
        isArchived: true,
        archivedAt: new Date().toISOString(),
        purgeAfter: '2027-01-08T06:30:00Z',
      });
    return json(d);
  });
  await page.goto('/');
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Vault', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Document vault' })).toBeVisible();
}

const card = (page, title) => page.getByRole('article', { name: title, exact: true });
const lastWrite = (state) => state.writes[state.writes.length - 1];
const menuFor = (page, title) => page.getByRole('button', { name: 'More actions for ' + title });
async function pick(page, title, item) {
  await menuFor(page, title).click();
  await page
    .getByRole('menu', { name: 'Document actions' })
    .getByRole('menuitem', { name: item, exact: true })
    .click();
}
const file = (name, mimeType, buffer = pdf) => ({ name, mimeType, buffer });

test('documents are listed under the month they were added, each with what it is', async ({
  page,
}) => {
  const state = newState('PRIMARY_ADMIN', library());
  await workspace(page, state);
  await expect(page.locator('.document-group > h3')).toHaveText([
    'Added in December 2026',
    'Added in November 2026',
  ]);
  expect(state.listQueries[0]).toMatchObject({ archived: 'false', limit: '30' });
  expect(state.listQueries[0]).not.toHaveProperty('category');

  const report = card(page, 'Blood test: report');
  await expect(report.getByText('Lab report · 8 Dec 2026 · PDF · 640 KB')).toBeVisible();
  await expect(report.getByText('Private to family and recipient')).toBeVisible();
  await expect(report.getByText(/^Uploaded by Asha Kulkarni · /)).toBeVisible();
  // A PDF has its own preview as the main action; Download is in its menu.
  await expect(report.getByRole('button', { name: 'Preview PDF', exact: true })).toBeVisible();
  await expect(report.getByRole('button', { name: 'Preview image' })).toHaveCount(0);
  await expect(report.getByRole('button', { name: 'Download', exact: true })).toHaveCount(0);

  const scan = card(page, 'Synthetic test image');
  await expect(scan.getByText('Scan · 8 Dec 2026 · PNG · 1 KB')).toBeVisible();
  await expect(scan.getByText('Shared with caregivers')).toBeVisible();
  await expect(scan.getByRole('button', { name: 'Preview image', exact: true })).toBeVisible();

  const old = card(page, 'Old prescription');
  await expect(old.getByText('Prescription · 8 Dec 2026 · PDF · 3.0 MB')).toBeVisible();
  await expect(old.getByText('Fictional summary')).toBeVisible();
  // Archived documents are not in the list until asked for.
  await expect(card(page, 'Archived insurance letter')).toHaveCount(0);

  // The rest of a document's actions are in its menu.
  await menuFor(page, 'Synthetic test image').click();
  await expect(
    page.getByRole('menu', { name: 'Document actions' }).getByRole('menuitem'),
  ).toHaveText(['Download', 'Stop sharing with caregivers', 'Archive']);
  await page.keyboard.press('Escape');
  await menuFor(page, 'Blood test: report').click();
  await expect(
    page.getByRole('menu', { name: 'Document actions' }).getByRole('menuitem'),
  ).toHaveText(['Download', 'Share with caregivers', 'Archive']);
});

test('a caregiver sees shared documents with no sharing or archive actions', async ({ page }) => {
  const state = newState('CAREGIVER', library());
  await workspace(page, state);
  const scan = card(page, 'Synthetic test image');
  await expect(scan.getByRole('button', { name: 'Preview image', exact: true })).toBeVisible();
  // Download is the only other action.
  await menuFor(page, 'Synthetic test image').click();
  await expect(
    page.getByRole('menu', { name: 'Document actions' }).getByRole('menuitem'),
  ).toHaveText(['Download']);
  await page.keyboard.press('Escape');
  await expect(menuFor(page, 'Blood test: report')).toHaveCount(0);
  await openFilters(page);
  await expect(page.getByLabel('Sort by')).toBeVisible();
  await expect(page.getByLabel('Archived records')).toHaveCount(0);
});

test('category chips, search as you type and sort each ask the server', async ({ page }) => {
  const state = newState('PRIMARY_ADMIN', library());
  await workspace(page, state);
  const chips = page.getByRole('group', { name: 'Category' });
  // On a phone the categories and the order are in the filter sheet; the search is on the page.
  await openFilters(page);
  await expect(chips.getByRole('button')).toHaveText([
    'All',
    'Prescriptions',
    'Lab reports',
    'Discharge summaries',
    'Scans',
    'Insurance',
    'Other',
  ]);
  await expect(chips.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
  await chips.getByRole('button', { name: 'Lab reports' }).click();
  await expect(chips.getByRole('button', { name: 'Lab reports' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(card(page, 'Blood test: report')).toBeVisible();
  await expect(card(page, 'Old prescription')).toHaveCount(0);
  expect(state.listQueries.at(-1)).toMatchObject({ category: 'LAB_REPORT' });
  await chips.getByRole('button', { name: 'All' }).click();
  await expect(card(page, 'Old prescription')).toBeVisible();
  await closeFilters(page);

  // No Search button: the list follows what is typed, after a short pause.
  await expect(page.getByRole('button', { name: 'Search', exact: true })).toHaveCount(0);
  await page.getByLabel('Search title').fill('prescr');
  await expect(card(page, 'Blood test: report')).toHaveCount(0);
  await expect(card(page, 'Old prescription')).toBeVisible();
  expect(state.listQueries.at(-1)).toMatchObject({ q: 'prescr' });

  await page.getByLabel('Search title').fill('nothing like this');
  await expect(page.getByText('No documents match this search.')).toBeVisible();
  await page.getByRole('button', { name: 'Show all documents' }).click();
  await expect(card(page, 'Blood test: report')).toBeVisible();
  await expect(page.getByLabel('Search title')).toHaveValue('');

  await openFilters(page);
  await page.getByLabel('Sort by').selectOption('oldest');
  await closeFilters(page);
  await expect(page.locator('.document-group > h3')).toHaveText([
    'Added in November 2026',
    'Added in December 2026',
  ]);
  expect(state.listQueries.at(-1)).toMatchObject({ sort: 'oldest' });
});

test('an image opens in a dialog over the list; Close returns to the button', async ({ page }) => {
  const state = newState('PRIMARY_ADMIN', library());
  await workspace(page, state);
  const opener = card(page, 'Synthetic test image').getByRole('button', {
    name: 'Preview image',
    exact: true,
  });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Synthetic test image' });
  const canvas = dialog.getByRole('img', { name: 'Preview of the selected document' });
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute('width', '3');
  await expect(dialog.getByText('Reduced-size preview only.', { exact: false })).toBeVisible();
  // The list itself holds no preview.
  await expect(page.locator('.document-list canvas')).toHaveCount(0);
  expect(state.contentReads).toEqual([id(12)]);

  // Download from the dialog saves it under its title.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Download', exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('Synthetic test image.png');

  await dialog.getByRole('button', { name: 'Close preview' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('the preview closes when a refresh no longer lists the document', async ({ page }) => {
  const state = newState('CAREGIVER', library());
  await workspace(page, state);
  await card(page, 'Synthetic test image')
    .getByRole('button', { name: 'Preview image', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Synthetic test image' });
  await expect(dialog.getByRole('img')).toBeVisible();
  // A refresh that still lists it leaves the preview alone and does not fetch it again.
  await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('focus')));
  await expect.poll(() => state.listQueries.length).toBeGreaterThan(1);
  await expect(dialog.getByRole('img')).toBeVisible();
  expect(state.contentReads).toHaveLength(1);
  // Sharing is withdrawn: the next refresh has no such document for a caregiver.
  const queries = state.listQueries.length;
  state.documents = state.documents.filter((d) => d.id !== id(12));
  await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('focus')));
  await expect.poll(() => state.listQueries.length).toBeGreaterThan(queries);
  await expect(dialog).toHaveCount(0);
  await expect(card(page, 'Synthetic test image')).toHaveCount(0);
});

test('a download is saved under the document title, without characters a file cannot hold', async ({
  page,
}) => {
  const state = newState('PRIMARY_ADMIN', library());
  await workspace(page, state);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    pick(page, 'Blood test: report', 'Download'),
  ]);
  expect(download.suggestedFilename()).toBe('Blood test report.pdf');
});

// The colour of one point of a drawn page, given as fractions of the canvas.
const colourAt = (canvas, [x, y]) =>
  canvas.evaluate(
    (el, at) => {
      const data = el
        .getContext('2d')
        .getImageData(Math.floor(el.width * at[0]), Math.floor(el.height * at[1]), 1, 1).data;
      return [data[0], data[1], data[2]];
    },
    [x, y],
  );
const dark = ([r, g, b]) => r < 60 && g < 60 && b < 60,
  red = ([r, g, b]) => r > 200 && g < 60 && b < 60,
  white = ([r, g, b]) => r > 240 && g > 240 && b > 240;
const pdfLibrary = () => [
  doc(21, 'Discharge summary', { category: 'DISCHARGE_SUMMARY', sizeBytes: twoPages.length }),
  doc(22, 'Clinic letter', { sizeBytes: onePage.length }),
  doc(23, 'Locked statement', { category: 'INSURANCE', sizeBytes: lockedPdf.length }),
  doc(24, 'Renamed web page', { sizeBytes: 64 }),
  doc(25, 'Damaged file'),
  doc(26, 'Synthetic WebP scan', { mimeType: 'image/webp', sizeBytes: 64 }),
];
function pdfState(role = 'PRIMARY_ADMIN') {
  const state = newState(role, pdfLibrary());
  state.files = {
    [id(21)]: twoPages,
    [id(22)]: onePage,
    [id(23)]: lockedPdf,
    [id(24)]: Buffer.from('<html><body>not a PDF</body></html>'.padEnd(64, ' ')),
  };
  return state;
}

test('a PDF opens page by page in a dialog and is read once, however many pages are turned', async ({
  page,
}) => {
  const state = pdfState();
  await workspace(page, state);
  const opener = card(page, 'Discharge summary').getByRole('button', {
    name: 'Preview PDF',
    exact: true,
  });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Discharge summary' });
  const pages = dialog.getByRole('group', { name: 'Pages' });
  await expect(pages.getByRole('status')).toHaveText('Page 1 of 2');
  const canvas = dialog.getByRole('img', { name: 'Page 1 of 2 of the selected document' });
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute('aria-busy', 'false');
  // A US Letter page fills the allowed width of 1600 canvas pixels.
  await expect(canvas).toHaveAttribute('width', '1600');
  await expect(canvas).toHaveAttribute('height', '2070');
  expect(dark(await colourAt(canvas, inBlack))).toBe(true);
  expect(white(await colourAt(canvas, inRed))).toBe(true);
  await expect(pages.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  await expect(
    dialog.getByText('links and form fields do not work here', { exact: false }),
  ).toBeVisible();

  await pages.getByRole('button', { name: 'Next page' }).click();
  await expect(pages.getByRole('status')).toHaveText('Page 2 of 2');
  const second = dialog.getByRole('img', { name: 'Page 2 of 2 of the selected document' });
  await expect(second).toHaveAttribute('aria-busy', 'false');
  expect(red(await colourAt(second, inRed))).toBe(true);
  expect(white(await colourAt(second, inBlack))).toBe(true);
  await expect(pages.getByRole('button', { name: 'Next page' })).toBeDisabled();

  await pages.getByRole('button', { name: 'Previous page' }).click();
  await expect(pages.getByRole('status')).toHaveText('Page 1 of 2');
  await expect(canvas).toHaveAttribute('aria-busy', 'false');
  expect(dark(await colourAt(canvas, inBlack))).toBe(true);

  // Turning pages read nothing more: one audited read for the whole preview.
  expect(state.contentReads).toEqual([id(21)]);
  // Nothing of the file is placed in the page as a frame, an embedded object or a link.
  await expect(page.locator('iframe, object, embed')).toHaveCount(0);
  await expect(dialog.getByRole('link')).toHaveCount(0);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Download', exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('Discharge summary.pdf');
  await dialog.getByRole('button', { name: 'Close preview' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('a one-page PDF shows the page with no page turner', async ({ page }) => {
  const state = pdfState('CAREGIVER');
  state.documents.forEach((d) => (d.sharedWithCaregivers = true));
  await workspace(page, state);
  await card(page, 'Clinic letter').getByRole('button', { name: 'Preview PDF' }).click();
  const dialog = page.getByRole('dialog', { name: 'Clinic letter' });
  const canvas = dialog.getByRole('img', { name: 'Preview of the selected document' });
  await expect(canvas).toHaveAttribute('aria-busy', 'false');
  expect(dark(await colourAt(canvas, inBlack))).toBe(true);
  await expect(dialog.getByRole('group', { name: 'Pages' })).toHaveCount(0);
});

test('a PDF that cannot be shown says why and leaves Download', async ({ page }) => {
  const state = pdfState();
  await workspace(page, state);
  const open = async (title) => {
    await card(page, title).getByRole('button', { name: 'Preview PDF' }).click();
    return page.getByRole('dialog', { name: title });
  };
  const close = async (dialog) => {
    await expect(dialog.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();
    await expect(dialog.locator('canvas')).toBeHidden();
    await dialog.getByRole('button', { name: 'Close preview' }).click();
    await expect(dialog).toHaveCount(0);
  };

  // Locked with a password nobody was asked for.
  let dialog = await open('Locked statement');
  await expect(dialog.getByRole('alert')).toHaveText(
    'This PDF is locked with a password, so it cannot be previewed. Download it to open it.',
  );
  await close(dialog);

  // Stored as a PDF but not one: refused before the viewer is given anything.
  dialog = await open('Renamed web page');
  await expect(dialog.getByRole('alert')).toHaveText(
    'This file could not be read as a PDF. Download it to check the original.',
  );
  await close(dialog);

  // Carries the PDF signature and nothing a viewer can draw.
  dialog = await open('Damaged file');
  await expect(dialog.getByRole('alert')).toHaveText(
    /^(This file could not be read as a PDF|Preview unavailable)\./,
  );
  await close(dialog);

  // The size on record does not match what arrived.
  state.files[id(22)] = twoPages;
  dialog = await open('Clinic letter');
  await expect(dialog.getByRole('alert')).toHaveText(
    'Preview unavailable. Refresh your authorized records or use Download if permitted.',
  );
  await close(dialog);
});

test('a WebP file has no preview: Download is its main action', async ({ page }) => {
  const state = pdfState();
  await workspace(page, state);
  const scan = card(page, 'Synthetic WebP scan');
  await expect(scan.getByRole('button', { name: 'Download', exact: true })).toBeVisible();
  await expect(scan.getByRole('button', { name: /^Preview/ })).toHaveCount(0);
});

test('sharing asks first and says who gains access', async ({ page }) => {
  const state = newState('PRIMARY_ADMIN', library());
  await workspace(page, state);
  await pick(page, 'Blood test: report', 'Share with caregivers');
  const question = page.getByRole('dialog', { name: 'Share with caregivers?' });
  await expect(
    question.getByText(
      'Caregivers in this care circle will be able to open and download "Blood test: report". The caregivers now are Sunita Pawar and Ravi Jadhav. Anyone who joins as a caregiver later will be able to open it too.',
    ),
  ).toBeVisible();
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(question).toHaveCount(0);
  expect(state.writes).toHaveLength(0);

  await pick(page, 'Blood test: report', 'Share with caregivers');
  await question.getByRole('button', { name: 'Share document' }).click();
  await expect(card(page, 'Blood test: report').getByText('Shared with caregivers')).toBeVisible();
  expect(lastWrite(state)).toMatchObject({
    method: 'PATCH',
    path: '/documents/' + id(11) + '/sharing',
    ifMatch: '"1"',
    body: { sharedWithCaregivers: true },
  });

  await pick(page, 'Blood test: report', 'Stop sharing with caregivers');
  const stop = page.getByRole('dialog', { name: 'Stop sharing with caregivers?' });
  await expect(stop.getByText(/A copy someone already downloaded stays with them\./)).toBeVisible();
  await stop.getByRole('button', { name: 'Stop sharing' }).click();
  await expect(
    card(page, 'Blood test: report').getByText('Private to family and recipient'),
  ).toBeVisible();
  expect(lastWrite(state)).toMatchObject({
    path: '/documents/' + id(11) + '/sharing',
    ifMatch: '"2"',
    body: { sharedWithCaregivers: false },
  });
});

test('archiving asks first; an archived document can be restored', async ({ page }) => {
  const state = newState('PRIMARY_ADMIN', library());
  await workspace(page, state);
  await pick(page, 'Old prescription', 'Archive');
  const question = page.getByRole('dialog', { name: 'Archive this document?' });
  await expect(
    question.getByText(
      'Nobody will be able to open "Old prescription" once it is archived. It can be restored for 30 days; after that it is removed.',
    ),
  ).toBeVisible();
  // The safe choice has focus first.
  await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await question.getByRole('button', { name: 'Archive document' }).click();
  await expect(card(page, 'Old prescription')).toHaveCount(0);
  expect(lastWrite(state)).toMatchObject({
    method: 'DELETE',
    path: '/documents/' + id(13),
    ifMatch: '"1"',
  });

  await openFilters(page);
  await page.getByLabel('Archived records').check();
  await closeFilters(page);
  expect(state.listQueries.at(-1)).toMatchObject({ archived: 'true' });
  const archived = card(page, 'Archived insurance letter');
  await expect(archived.getByText('Archived', { exact: true })).toBeVisible();
  await expect(archived.getByText(/^Can be restored until /)).toBeVisible();
  // Nothing in an archived document can be opened.
  await expect(archived.getByRole('button')).toHaveText(['Restore']);
  await archived.getByRole('button', { name: 'Restore' }).click();
  await expect(archived).toHaveCount(0);
  expect(lastWrite(state)).toMatchObject({
    method: 'POST',
    path: '/documents/' + id(14) + '/restore',
    ifMatch: '"1"',
  });
  await openFilters(page);
  await page.getByLabel('Archived records').uncheck();
  await closeFilters(page);
  await expect(card(page, 'Archived insurance letter')).toBeVisible();
});

test('on a phone the search stays on the page and the other filters open in a sheet', async ({
  page,
}) => {
  const state = newState('PRIMARY_ADMIN', library());
  await workspace(page, state);
  const toggle = page.getByRole('button', { name: /^Filters/ });
  const chips = page.getByRole('group', { name: 'Category' });
  if (page.viewportSize().width > 740) {
    // A wide screen has room for all of it.
    await expect(toggle).toHaveCount(0);
    await expect(chips).toBeVisible();
    await expect(
      page.getByRole('group', { name: 'Search and sort documents' }).getByLabel('Sort by'),
    ).toBeVisible();
    return;
  }
  await expect(page.getByLabel('Search title')).toBeVisible();
  await expect(chips).toHaveCount(0);
  await expect(page.getByLabel('Sort by')).toHaveCount(0);
  await expect(toggle).toHaveText('Filters');
  await toggle.click();
  const sheet = page.getByRole('dialog', { name: 'Filter documents' });
  await sheet.getByRole('button', { name: 'Lab reports' }).click();
  await expect(card(page, 'Old prescription')).toHaveCount(0);
  await sheet.getByLabel('Archived records').check();
  // The order of the list is not counted as a filter.
  await sheet.getByLabel('Sort by').selectOption('oldest');
  await expect.poll(() => state.listQueries.at(-1)?.sort).toBe('oldest');
  expect(state.listQueries.at(-1)).toMatchObject({ category: 'LAB_REPORT', archived: 'true' });
  await sheet.getByRole('button', { name: 'Show results' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(toggle).toHaveText('Filters (2)');
  await expect(toggle).toBeFocused();
  // What was typed in the search is kept beside the sheet's choices.
  await page.getByLabel('Search title').fill('blood');
  await expect.poll(() => state.listQueries.at(-1)?.q).toBe('blood');
  expect(state.listQueries.at(-1)).toMatchObject({ category: 'LAB_REPORT', archived: 'true' });
  expect(
    await page.evaluate(() => globalThis.document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize().width);
});

test('upload: a file that cannot be stored is refused when chosen; a good one suggests a title', async ({
  page,
}) => {
  const state = newState('PRIMARY_ADMIN', library());
  await workspace(page, state);
  await page.getByRole('button', { name: 'Upload document' }).click();
  const panel = page.getByRole('dialog', { name: 'Upload document' });
  await expect(
    panel.getByText('PDF, JPEG, PNG or WebP · up to 15 MB', { exact: false }),
  ).toBeVisible();

  await panel.getByLabel('File', { exact: true }).setInputFiles(file('notes.txt', 'text/plain'));
  await expect(
    panel.getByText('This kind of file cannot be stored. Choose a PDF, JPEG, PNG or WebP file.'),
  ).toBeVisible();
  await expect(panel.getByText(/^Chosen: /)).toHaveCount(0);
  await expect(panel.getByLabel('Title')).toHaveValue('');

  await panel
    .getByLabel('File', { exact: true })
    .setInputFiles(file('too-big.pdf', 'application/pdf', Buffer.alloc(15 * 1024 * 1024 + 1)));
  await expect(
    panel.getByText('This file is 15.0 MB. The largest that can be stored is 15 MB.'),
  ).toBeVisible();

  await panel
    .getByLabel('File', { exact: true })
    .setInputFiles(file('blood_test-report.pdf', 'application/pdf'));
  await expect(panel.getByText('Chosen: blood_test-report.pdf · 1 KB')).toBeVisible();
  await expect(panel.getByText(/cannot be stored|largest that can be stored/)).toHaveCount(0);
  await expect(panel.getByLabel('Title')).toHaveValue('blood test report');
  // Another file replaces a suggested title, never a typed one.
  await panel
    .getByLabel('File', { exact: true })
    .setInputFiles(file('second_file.pdf', 'application/pdf'));
  await expect(panel.getByLabel('Title')).toHaveValue('second file');
  await panel.getByLabel('Title').fill('My own title');
  await panel
    .getByLabel('File', { exact: true })
    .setInputFiles(file('third_file.pdf', 'application/pdf'));
  await expect(panel.getByLabel('Title')).toHaveValue('My own title');
  expect(state.writes).toHaveLength(0);
});

test('upload: the file controls are named buttons, and the camera is offered on a phone', async ({
  page,
}) => {
  const state = newState('PRIMARY_ADMIN', library());
  await workspace(page, state);
  await page.getByRole('button', { name: 'Upload document' }).click();
  const panel = page.getByRole('dialog', { name: 'Upload document' });
  // The browser's own file control always reads "Choose file": it is kept off screen.
  expect(
    await panel
      .locator('input[type=file]')
      .evaluateAll((inputs) => inputs.map((input) => input.offsetWidth <= 1)),
  ).toEqual([true, true]);

  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    panel.getByRole('button', { name: 'Choose a file', exact: true }).click(),
  ]);
  expect(await chooser.element().getAttribute('capture')).toBeNull();
  await chooser.setFiles(file('Blood test report.pdf', 'application/pdf'));
  await expect(panel.getByText(/^Chosen: Blood test report\.pdf/)).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Choose another file' })).toBeVisible();

  const photo = panel.getByRole('button', { name: 'Take a photo', exact: true });
  const hint = panel.getByText('Or drop a file here.');
  if (await page.evaluate(() => globalThis.matchMedia('(pointer: coarse)').matches)) {
    // A finger: the camera button opens the camera, and nothing can be dropped.
    const [camera] = await Promise.all([page.waitForEvent('filechooser'), photo.click()]);
    expect(await camera.element().getAttribute('capture')).toBe('environment');
    expect(await camera.element().getAttribute('accept')).toBe('image/jpeg,image/png,image/webp');
    await camera.setFiles(file('photo.jpg', 'image/jpeg'));
    await expect(panel.getByText(/^Chosen: photo\.jpg/)).toBeVisible();
    await expect(hint).toBeHidden();
  } else {
    await expect(photo).toBeHidden();
    await expect(hint).toBeVisible();
  }
});

test('upload: problems are named at their fields, then the four steps run and the document appears', async ({
  page,
}) => {
  const state = newState('PRIMARY_ADMIN', library());
  await workspace(page, state);
  await page.getByRole('button', { name: 'Upload document' }).click();
  const panel = page.getByRole('dialog', { name: 'Upload document' });
  await panel.getByRole('button', { name: 'Upload document' }).click();
  await expect(
    panel.getByText('Some details need attention before this can be uploaded.'),
  ).toBeVisible();
  await expect(panel.getByText('Choose the file to upload.')).toBeVisible();
  await expect(panel.getByText('Enter a title (up to 200 characters).')).toBeVisible();
  await expect(panel.getByText('Tick the confirmation before uploading.')).toBeVisible();
  expect(state.writes).toHaveLength(0);

  await panel
    .getByLabel('File', { exact: true })
    .setInputFiles(file('discharge_summary.pdf', 'application/pdf'));
  await panel.getByRole('radio', { name: 'Discharge summary' }).check();
  await panel.getByLabel('Share with caregivers').check();
  await panel.getByText('More details (optional)').click();
  await panel.getByLabel('Summary', { exact: true }).fill('Fictional summary of the stay');
  await panel.getByLabel('Summary source').selectOption('CLINICIAN_PROVIDED');
  await panel.getByLabel('I confirm this file contains fictional test data only.').check();
  await panel.getByRole('button', { name: 'Upload document' }).click();

  await expect(panel).toHaveCount(0);
  await expect(page.getByText('Document saved successfully.')).toBeVisible();
  // The old receipt told people to copy an ID into a form that has no such field.
  await expect(page.getByText(/receipt ID/i)).toHaveCount(0);
  // The new document is in the list, set apart from the others.
  const added = card(page, 'discharge summary');
  await expect(added).toBeVisible();
  await expect(added).toHaveClass(/document-new/);
  await expect(card(page, 'Blood test: report')).not.toHaveClass(/document-new/);
  await expect(added.getByText('Shared with caregivers')).toBeVisible();

  expect(state.writes.map((w) => w.path)).toEqual([
    '/groups/' + groupId + '/documents/presign-upload',
    '/upload-sessions/' + id(800) + '/validate',
    '/groups/' + groupId + '/documents',
  ]);
  expect(state.storagePosts).toBe(1);
  expect(state.writes[0].body).toMatchObject({
    fileName: 'discharge_summary.pdf',
    mimeType: 'application/pdf',
    sizeBytes: pdf.length,
  });
  expect(state.writes[0].body.checksum).toMatch(/^[0-9a-f]{64}$/);
  expect(state.writes[1].ifMatch).toBe('"1"');
  expect(state.writes[2].body).toEqual({
    title: 'discharge summary',
    category: 'DISCHARGE_SUMMARY',
    documentDate: todayInZone(),
    sharedWithCaregivers: true,
    summary: 'Fictional summary of the stay',
    summaryProvenance: 'CLINICIAN_PROVIDED',
    uploadId: id(800),
  });
});

test('upload: a step that fails keeps the panel; the same upload is retried, not started twice', async ({
  page,
}) => {
  const state = newState('PRIMARY_ADMIN', library());
  await workspace(page, state);
  await page.getByRole('button', { name: 'Upload document' }).click();
  const panel = page.getByRole('dialog', { name: 'Upload document' });
  await panel
    .getByLabel('File', { exact: true })
    .setInputFiles(file('lab_report.pdf', 'application/pdf'));
  await panel.getByLabel('I confirm this file contains fictional test data only.').check();
  state.refuse = '/validate';
  await panel.getByRole('button', { name: 'Upload document' }).click();

  await expect(
    panel.getByRole('alert').filter({ hasText: /dependency unavailable/i }),
  ).toBeVisible();
  await expect(
    panel.getByText('Not confirmed. Retry the same upload, or check the vault and start over.'),
  ).toBeVisible();
  // The file reached storage; the check is the step that is still open.
  const steps = panel.getByRole('list', { name: 'Upload steps' }).getByRole('listitem');
  await expect(steps).toHaveText(['Preparing', 'Uploading', 'Checking', 'Saved']);
  await expect(steps.nth(2)).toHaveAttribute('aria-current', 'step');
  // What was entered is locked to the upload that is under way.
  await expect(panel.getByLabel('Title')).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Start over' })).toBeVisible();

  await panel.getByRole('button', { name: 'Retry same upload' }).click();
  await expect(panel).toHaveCount(0);
  await expect(card(page, 'lab report')).toBeVisible();
  const paths = state.writes.map((w) => w.path.split('/').pop());
  expect(paths).toEqual(['presign-upload', 'validate', 'validate', 'documents']);
  expect(state.storagePosts).toBe(1);
  // The retry is the same request, so the server cannot run it twice.
  expect(state.writes[2].key).toBe(state.writes[1].key);
});

test('a caregiver must name their handover; private evidence is saved but not listed', async ({
  page,
}) => {
  const state = newState('CAREGIVER', library());
  state.tasks = [
    {
      id: id(21),
      groupId,
      version: 1,
      assignmentVersion: 3,
      scheduleVersion: 1,
      createdBy: asha,
      type: 'LAB_TEST',
      title: 'Fictional blood test',
      scheduledAt: '2026-12-09T06:30:00Z',
      assigneeId: me,
      assignmentStatus: 'ACCEPTED',
      executionStatus: 'NOT_STARTED',
      isOverdue: false,
      requiresDocumentUpload: true,
      prerequisiteDocIds: [],
      checklist: [],
      updatedAt: '2026-12-09T06:30:00Z',
    },
  ];
  await workspace(page, state);
  await page.getByRole('button', { name: 'Upload document' }).click();
  const panel = page.getByRole('dialog', { name: 'Upload document' });
  // Sharing is not a caregiver's choice.
  await expect(panel.getByLabel('Share with caregivers')).toHaveCount(0);
  await panel
    .getByLabel('File', { exact: true })
    .setInputFiles(file('lab_result.pdf', 'application/pdf'));
  await panel.getByLabel('I confirm this file contains fictional test data only.').check();
  await panel.getByRole('button', { name: 'Upload document' }).click();
  await expect(panel.getByText('Choose the handover this document belongs to.')).toBeVisible();
  expect(state.writes).toHaveLength(0);

  await panel
    .getByLabel('Linked handover (required)')
    .selectOption({ label: 'Fictional blood test' });
  await panel.getByRole('button', { name: 'Upload document' }).click();
  await expect(panel).toHaveCount(0);
  expect(state.writes[0].body).toMatchObject({ linkedTaskId: id(21), assignmentVersion: 3 });
  expect(state.writes.at(-1).body).toMatchObject({ sharedWithCaregivers: false });
  const note = page.getByRole('status').filter({ hasText: 'attached to your handover' });
  await expect(note.getByText('lab result')).toBeVisible();
  await expect(card(page, 'lab result')).toHaveCount(0);
  await note.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await expect(note).toHaveCount(0);
});

test('closing the upload panel with something entered asks first', async ({ page }) => {
  const state = newState('PRIMARY_ADMIN', library());
  await workspace(page, state);
  const opener = page.getByRole('button', { name: 'Upload document' });
  await opener.click();
  const panel = page.getByRole('dialog', { name: 'Upload document' });
  // Untouched, it simply closes.
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect(panel).toHaveCount(0);
  await expect(opener).toBeFocused();

  await opener.click();
  await panel.getByLabel('Title').fill('Half-entered');
  await page.keyboard.press('Escape');
  const question = page.getByRole('dialog', { name: 'Discard changes?' });
  await question.getByRole('button', { name: 'Keep editing' }).click();
  await expect(panel.getByLabel('Title')).toHaveValue('Half-entered');
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await question.getByRole('button', { name: 'Discard changes' }).click();
  await expect(panel).toHaveCount(0);
  expect(state.writes).toHaveLength(0);
});

test('where documents cannot be uploaded, the panel says so in plain words', async ({ page }) => {
  const state = newState('PRIMARY_ADMIN', library());
  state.vaultEnabled = false;
  await workspace(page, state);
  await page.getByRole('button', { name: 'Upload document' }).click();
  const panel = page.getByRole('dialog', { name: 'Upload document' });
  await expect(
    panel.getByText('Documents cannot be uploaded on this site right now.'),
  ).toBeVisible();
  await expect(panel.getByText(/S3|ClamAV/)).toHaveCount(0);
  await expect(panel.getByLabel('File', { exact: true })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(panel).toHaveCount(0);
});

test('an empty vault invites the first upload; a caregiver is told what will appear', async ({
  page,
}) => {
  const state = newState('PRIMARY_ADMIN', []);
  await workspace(page, state);
  await expect(page.getByText('No documents yet.')).toBeVisible();
  await expect(page.locator('.empty-state svg.empty-picture')).toHaveAttribute(
    'data-picture',
    'documents',
  );
  await page.getByRole('button', { name: 'Upload the first document' }).click();
  await expect(page.getByRole('dialog', { name: 'Upload document' })).toBeVisible();
});

test('a caregiver with nothing shared, and a list that cannot be loaded', async ({ page }) => {
  const state = newState('CAREGIVER', []);
  await workspace(page, state);
  await expect(page.getByText('No documents are shared with you yet.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Upload the first document' })).toHaveCount(0);
  state.listFails = true;
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByText('Documents could not be loaded.')).toBeVisible();
  await expect(page.getByText('No documents are shared with you yet.')).toHaveCount(0);
});

test('nothing is wider than a phone screen, in the list or in the upload panel', async ({
  page,
}) => {
  const state = newState('PRIMARY_ADMIN', [
    ...library(),
    doc(15, 'A document with a very long title that has to wrap on a narrow phone screen'),
  ]);
  await workspace(page, state);
  await page.setViewportSize({ width: 360, height: 780 });
  const fits = () =>
    page.evaluate(
      () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1,
    );
  expect(await fits()).toBe(true);
  await page.getByRole('button', { name: 'Upload document' }).click();
  const panel = page.getByRole('dialog', { name: 'Upload document' });
  await expect(panel.getByLabel('Title')).toBeVisible();
  const box = await panel.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(361);
  expect(
    await panel.evaluate((el) => {
      const body = el.querySelector('.ui-dialog-body');
      return body.scrollWidth <= body.clientWidth + 1;
    }),
  ).toBe(true);
});
