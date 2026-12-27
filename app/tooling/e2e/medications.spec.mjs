import { expect, test } from '@playwright/test';
import { closeFilters, openFilters, recordDose } from './shell-actions.mjs';

// Medications (UI/UX step 6): the day's doses by part of the day with a progress line, one dialog
// for recording a dose, a Medicines view, and panels and dialogs for adding, changing, stopping
// and recording an as-needed dose. Every API call is mocked; the mock keeps doses and medicines
// in memory and applies each write. The browser's clock is fixed at noon in the circle's time
// zone, so "due now", "upcoming" and the parts of the day do not depend on when the tests run.

const me = '000000000000000000000001',
  groupId = '000000000000000000000002',
  asha = '000000000000000000000003',
  day = '2026-12-09',
  zone = 'Asia/Kolkata';
/** An instant of the test day on the circle's clock. */
const at = (clock) => new Date(day + 'T' + clock + ':00+05:30').toISOString();
const NOON = at('12:00');
const id = (n) => String(n).padStart(24, '0');
/** A day on the device's own calendar, which the date and time fields use. */
const deviceDay = (page, days = 0) =>
  page.evaluate((offset) => {
    const d = new Date(),
      two = (n) => String(n).padStart(2, '0');
    d.setDate(d.getDate() + offset);
    return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate());
  }, days);
const token =
  'test.' +
  Buffer.from(
    JSON.stringify({ sub: me, sid: me, exp: Math.floor(Date.parse(NOON) / 1000) + 900 }),
  ).toString('base64url') +
  '.test';

const dose = (n, name, clock, patch = {}) => ({
  id: id(n),
  groupId,
  medicationId: id(500 + n),
  version: 1,
  scheduleVersion: 1,
  doseType: 'SCHEDULED',
  scheduledAt: at(clock),
  status: 'SCHEDULED',
  reminderState: 'PENDING',
  medicationName: name,
  dosage: '1 tablet',
  instructions: 'With water',
  ...patch,
});
/** A medicine taken at 8 AM and 9 PM unless `patch` gives it another schedule. */
function medicine(n, name, patch = {}) {
  const record = {
    id: id(n),
    groupId,
    version: 1,
    scheduleVersion: 1,
    timezone: zone,
    isActive: true,
    updatedAt: NOON,
    name,
    dosage: '1 tablet',
    instructions: 'With water',
    source: 'Fictional clinician',
    startAt: at('00:00'),
    endAt: null,
    linkedPrescriptionDocId: null,
    frequencyType: 'FIXED_TIMES',
    fixedTimes: ['08:00', '21:00'],
    ...patch,
  };
  if (record.frequencyType !== 'FIXED_TIMES') delete record.fixedTimes;
  return record;
}

/** A day with one dose of every kind. */
const fullDay = () => [
  dose(11, 'Fictional night syrup', '02:00', { status: 'MISSED' }),
  dose(12, 'Fictional tablet A', '08:00', {
    status: 'TAKEN',
    actedAt: at('08:05'),
    actedBy: asha,
    recordedAt: at('08:05'),
  }),
  dose(13, 'Fictional tablet B', '11:30'),
  dose(14, 'Fictional tablet C', '14:00'),
  dose(15, 'Fictional capsule', '21:00', {
    claim: { userId: asha, expiresAt: at('12:04') },
  }),
  dose(16, 'Fictional pain relief', '10:15', {
    doseType: 'PRN',
    scheduledAt: null,
    status: 'TAKEN',
    reminderState: 'NOT_APPLICABLE',
    actedAt: at('10:15'),
    actedBy: me,
    recordedAt: at('10:15'),
  }),
];

function newState(role, doses, medicines = []) {
  return {
    role,
    doses,
    medicines,
    writes: [],
    planned: {},
    plannedQueries: [],
    doseQueries: [],
    medicineQueries: [],
    // The next write is answered with this error once, then cleared.
    refuseNext: null,
    dosesFail: false,
    weekQueries: [],
    weekFail: false,
  };
}

/** The seven days ending on `end`, oldest first. */
const weekDates = (end) =>
  [6, 5, 4, 3, 2, 1, 0].map((n) =>
    new Date(Date.parse(end) - n * 86400000).toISOString().slice(0, 10),
  );
/**
 * The Week view's answer: two medicines in the week that ends on the test day (one of them
 * stopped), nothing in earlier weeks.
 */
function weekFor(end) {
  const dates = weekDates(end);
  const cell = (date, marks, asNeeded = 0) => ({ date, marks, cancelled: 0, asNeeded });
  const medications =
    end === day
      ? [
          {
            medicationId: id(51),
            name: 'Metformin',
            dosage: '500 mg',
            instructions: 'After breakfast and after dinner',
            isActive: true,
            days: dates.map((date, i) =>
              cell(
                date,
                i === 2
                  ? ['TAKEN', 'MISSED']
                  : i === 6
                    ? ['TAKEN', 'SCHEDULED']
                    : ['TAKEN', 'TAKEN'],
              ),
            ),
          },
          {
            medicationId: id(52),
            name: 'Old syrup',
            dosage: '10 ml',
            instructions: 'At night',
            isActive: false,
            days: dates.map((date, i) => cell(date, i === 0 ? ['SKIPPED'] : [], i === 1 ? 1 : 0)),
          },
        ]
      : [];
  const count = (i, mark) =>
    medications.reduce((n, m) => n + m.days[i].marks.filter((x) => x === mark).length, 0);
  return {
    groupId,
    timezone: zone,
    start: dates[0],
    end,
    today: day,
    days: dates.map((date, i) => ({
      date,
      taken: count(i, 'TAKEN'),
      skipped: count(i, 'SKIPPED'),
      missed: count(i, 'MISSED'),
      notYet: count(i, 'SCHEDULED'),
      cancelled: 0,
      asNeeded: medications.reduce((n, m) => n + m.days[i].asNeeded, 0),
    })),
    medications,
    truncated: false,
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
    updatedAt: NOON,
  };
  const members = [
    { userId: me, name: 'QA user', role: state.role, version: 1 },
    { userId: asha, name: 'Asha Kulkarni', role: 'FAMILY_MEMBER', version: 1 },
  ];
  await page.clock.setFixedTime(new Date(NOON));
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
        tasks: [],
        medications: [],
        doseLogs: [],
        truncated: false,
        members,
      });
    if (path === '/groups/' + groupId + '/sync-status')
      return json({ membershipVersion: 1, revision: null });
    if (path === '/notifications/unread-count') return json({ count: 0, capped: false });
    if (path === '/groups/' + groupId + '/documents') return json({ items: [], nextCursor: null });
    if (method === 'GET') {
      if (path === '/groups/' + groupId + '/dose-summary') {
        state.weekQueries.push(Object.fromEntries(url.searchParams));
        if (state.weekFail) return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
        return json(weekFor(url.searchParams.get('end') ?? day));
      }
      if (path === '/groups/' + groupId + '/medication-logs') {
        state.doseQueries.push(Object.fromEntries(url.searchParams));
        if (state.dosesFail) return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
        const status = url.searchParams.get('status');
        // Only the test day has doses.
        const items =
          url.searchParams.get('date') === day
            ? state.doses.filter((d) => !status || d.status === status)
            : [];
        return json({ items, nextCursor: null });
      }
      if (path === '/groups/' + groupId + '/planned-doses') {
        state.plannedQueries.push(url.searchParams.get('date'));
        return json({ items: state.planned[url.searchParams.get('date')] ?? [], nextCursor: null });
      }
      if (path === '/groups/' + groupId + '/medications') {
        state.medicineQueries.push(Object.fromEntries(url.searchParams));
        const active = url.searchParams.get('isActive');
        return json({
          items: state.medicines.filter((m) => !active || String(m.isActive) === active),
          nextCursor: null,
        });
      }
      return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
    }
    // Writes: recorded, optionally refused once, then applied to the records in memory.
    const body = request.postData() ? request.postDataJSON() : null;
    state.writes.push({
      method,
      path,
      body,
      ifMatch: request.headers()['if-match'] ?? null,
      key: request.headers()['idempotency-key'] ?? null,
    });
    if (state.refuseNext) {
      const refusal = state.refuseNext;
      state.refuseNext = null;
      return error(route, refusal.status, refusal.code);
    }
    if (path === '/groups/' + groupId + '/medications') {
      const created = medicine(900 + state.medicines.length, body.name, body);
      state.medicines = [created, ...state.medicines];
      return route.fulfill({ status: 201, json: created });
    }
    const log = /^\/medication-logs\/([a-f0-9]{24})\/([a-z]+)$/.exec(path);
    if (log) {
      const d = state.doses.find((x) => x.id === log[1]);
      if (!d) return error(route, 404, 'NOT_FOUND');
      d.version++;
      if (log[2] === 'claim') d.claim = { userId: me, expiresAt: at('12:05') };
      if (log[2] === 'release') d.claim = null;
      if (log[2] === 'ack' || log[2] === 'correct') {
        Object.assign(d, {
          status: body.status,
          actedAt: body.actedAt,
          actedBy: me,
          recordedAt: NOON,
          claim: null,
        });
        delete d.skipReason;
        if (body.skipReason) d.skipReason = body.skipReason;
        if (body.lateReason) d.lateReason = body.lateReason;
      }
      return json(d);
    }
    const med = /^\/medications\/([a-f0-9]{24})(\/[a-z-]+)?$/.exec(path);
    if (med) {
      const m = state.medicines.find((x) => x.id === med[1]);
      if (!m) return error(route, 404, 'NOT_FOUND');
      if (med[2] === '/prn-logs') {
        const taken = dose(700 + state.doses.length, m.name, '12:00', {
          doseType: 'PRN',
          scheduledAt: null,
          status: 'TAKEN',
          reminderState: 'NOT_APPLICABLE',
          actedAt: body.actedAt,
          actedBy: me,
          recordedAt: NOON,
        });
        state.doses = [...state.doses, taken];
        return route.fulfill({ status: 201, json: taken });
      }
      m.version++;
      if (med[2] === '/stop') m.isActive = false;
      else {
        for (const key of ['fixedTimes', 'intervalHours', 'minIntervalHours']) delete m[key];
        Object.assign(m, body, { scheduleVersion: m.scheduleVersion + 1 });
      }
      return json(m);
    }
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
  await page.goto('/');
  await page.getByLabel('Email address').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Medications', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Medication views' })).toBeVisible();
}

/** The card of the dose with this medicine name. */
const doseCard = (page, name) => page.getByRole('article', { name, exact: true });
const lastWrite = (state) => state.writes[state.writes.length - 1];
const openMedicines = (page) =>
  page
    .getByRole('navigation', { name: 'Medication views' })
    .getByRole('button', { name: 'Medicines', exact: true })
    .click();

test('the day lists doses by part of the day, in time order, with a progress line', async ({
  page,
}) => {
  const state = newState('CAREGIVER', fullDay());
  await workspace(page, state);
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  await expect(page.getByText('Wed, 9 Dec 2026 · Asia/Kolkata time')).toBeVisible();
  await expect(page.getByText('1 of 5 taken · 1 missed · 1 as needed')).toBeVisible();
  await expect(page.getByRole('progressbar', { name: /^Doses taken: 1 of 5 taken/ })).toBeVisible();
  // Parts of the day in order; the as-needed dose sits where it was taken.
  await expect(page.locator('.dose-group > h3')).toHaveText([
    'Early hours',
    'Morning',
    'Afternoon',
    'Night',
  ]);
  const morning = page.getByRole('region', { name: 'Morning' });
  await expect(morning.getByRole('heading', { level: 4 })).toHaveText([
    'Fictional tablet A',
    'Fictional pain relief',
    'Fictional tablet B',
  ]);
  expect(state.doseQueries[0]).toMatchObject({ date: day });

  const taken = doseCard(page, 'Fictional tablet A');
  await expect(taken.getByText('8:00 AM', { exact: true })).toBeVisible();
  await expect(taken.getByText('Taken', { exact: true })).toBeVisible();
  await expect(taken.getByText('Taken at 8:05 AM · Asha Kulkarni')).toBeVisible();
  await expect(taken.getByRole('button')).toHaveCount(0);

  const due = doseCard(page, 'Fictional tablet B');
  await expect(due.getByText('Due now', { exact: true })).toBeVisible();
  await expect(due.getByText('Next dose to give')).toBeVisible();
  await expect(due.getByRole('button', { name: 'Taken', exact: true })).toBeEnabled();

  const later = doseCard(page, 'Fictional tablet C');
  await expect(later.getByText('Upcoming', { exact: true })).toBeVisible();
  await expect(later.getByText('Next dose to give')).toHaveCount(0);

  const missed = doseCard(page, 'Fictional night syrup');
  await expect(missed.getByText('Missed', { exact: true })).toBeVisible();
  await expect(missed.getByText(/not proof that the dose was not given/)).toBeVisible();

  const asNeeded = doseCard(page, 'Fictional pain relief');
  await expect(asNeeded.getByText('As needed', { exact: true })).toBeVisible();
  await expect(asNeeded.getByText('Taken at 10:15 AM · QA user')).toBeVisible();

  const claimed = doseCard(page, 'Fictional capsule');
  await expect(claimed.getByText('Asha Kulkarni will give this · until 12:04 PM')).toBeVisible();
  await expect(claimed.getByRole('button', { name: "I'll give this" })).toHaveCount(0);
});

test('previous day, next day and the date field ask for that day; Today comes back', async ({
  page,
}) => {
  const state = newState('CAREGIVER', fullDay());
  await workspace(page, state);
  const today = page.getByRole('button', { name: 'Today', exact: true });
  await expect(today).toBeDisabled();
  await page.getByRole('button', { name: 'Previous day' }).click();
  await expect(page.getByRole('heading', { name: 'Yesterday', exact: true })).toBeVisible();
  await expect(page.getByText('No doses on this day.')).toBeVisible();
  await expect.poll(() => state.doseQueries.at(-1).date).toBe('2026-12-08');
  // No progress line and no "next dose" on a day with nothing, or on another day.
  await expect(page.getByRole('progressbar')).toHaveCount(0);

  await today.click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  await expect(doseCard(page, 'Fictional tablet B')).toBeVisible();
  await page.getByRole('button', { name: 'Next day' }).click();
  await expect(page.getByRole('heading', { name: 'Tomorrow', exact: true })).toBeVisible();
  await expect.poll(() => state.doseQueries.at(-1).date).toBe('2026-12-10');

  await page.getByLabel('Date', { exact: true }).fill('2026-11-30');
  await expect(page.getByRole('heading', { name: 'Mon, 30 Nov 2026', exact: true })).toBeVisible();
  await expect.poll(() => state.doseQueries.at(-1).date).toBe('2026-11-30');
  // Any day can be looked at, past or to come, within sensible years.
  await expect(page.getByLabel('Date', { exact: true })).toHaveAttribute('min', '1900-01-01');
  await expect(page.getByLabel('Date', { exact: true })).toHaveAttribute('max', '2036-12-31');
});

test('Taken opens one dialog with the reminder and records the dose once', async ({ page }) => {
  const state = newState('CAREGIVER', fullDay());
  await workspace(page, state);
  const card = doseCard(page, 'Fictional tablet B');
  const opener = card.getByRole('button', { name: 'Taken', exact: true });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Record dose as taken' });
  await expect(dialog.getByText('Fictional tablet B')).toBeVisible();
  await expect(dialog.getByText('· 1 tablet · 11:30 AM')).toBeVisible();
  await expect(
    dialog.getByText(
      'Record only an action that already happened. This does not confirm whether another person administered a dose.',
    ),
  ).toBeVisible();
  // Nothing more is asked for a dose that is simply taken on time.
  await expect(dialog.getByRole('textbox')).toHaveCount(0);
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  expect(state.writes).toHaveLength(0);

  // Escape closes it without recording, and focus goes back to the button.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  expect(state.writes).toHaveLength(0);

  await opener.click();
  await dialog.getByRole('button', { name: 'Confirm taken' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card.getByText('Taken at 12:00 PM · QA user')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Taken', exact: true })).toHaveCount(0);
  await expect(page.getByText('2 of 5 taken · 1 missed · 1 as needed')).toBeVisible();
  // The next dose to give moves on.
  await expect(doseCard(page, 'Fictional tablet C').getByText('Next dose to give')).toBeVisible();
  expect(state.writes).toHaveLength(1);
  expect(lastWrite(state)).toMatchObject({
    method: 'POST',
    path: '/medication-logs/' + id(13) + '/ack',
    ifMatch: '"1"',
    body: { status: 'TAKEN', actedAt: NOON },
  });
  expect(Object.keys(lastWrite(state).body).sort()).toEqual(['actedAt', 'status']);
  expect(lastWrite(state).key).toMatch(/^[0-9a-f-]{36}$/);
});

test('Skipped needs a reason; closing with one typed asks before discarding it', async ({
  page,
}) => {
  const state = newState('CAREGIVER', fullDay());
  await workspace(page, state);
  const card = doseCard(page, 'Fictional tablet B');
  await card.getByRole('button', { name: 'Skipped', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Record dose as skipped' });
  const reason = dialog.getByLabel('Reason for skipping');
  // Without a reason nothing is sent.
  await dialog.getByRole('button', { name: 'Confirm skipped' }).click();
  await expect(dialog).toBeVisible();
  expect(state.writes).toHaveLength(0);
  // Spaces are not a reason.
  await reason.fill('   ');
  await dialog.getByRole('button', { name: 'Confirm skipped' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Give the reason the dose was skipped.');
  expect(state.writes).toHaveLength(0);

  await reason.fill('Felt unwell');
  await dialog.getByRole('button', { name: 'Back' }).click();
  const question = page.getByRole('dialog', { name: 'Discard changes?' });
  await question.getByRole('button', { name: 'Keep editing' }).click();
  await expect(reason).toHaveValue('Felt unwell');

  await dialog.getByRole('button', { name: 'Confirm skipped' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card.getByText('Skipped', { exact: true })).toBeVisible();
  await expect(card.getByText('Reason: Felt unwell')).toBeVisible();
  expect(lastWrite(state).body).toEqual({
    status: 'SKIPPED',
    actedAt: NOON,
    skipReason: 'Felt unwell',
  });
});

test('a missed dose asks why it is recorded late; another member\u2019s word must be acknowledged', async ({
  page,
}) => {
  const state = newState('CAREGIVER', fullDay());
  await workspace(page, state);
  await doseCard(page, 'Fictional night syrup')
    .getByRole('button', { name: 'Taken', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Record dose as taken' });
  await dialog.getByLabel('Reason for recording late').fill('Given at 2, noted in the morning');
  await dialog.getByRole('button', { name: 'Confirm taken' }).click();
  await expect(dialog).toHaveCount(0);
  expect(lastWrite(state).body).toEqual({
    status: 'TAKEN',
    actedAt: NOON,
    lateReason: 'Given at 2, noted in the morning',
  });
  await expect(
    doseCard(page, 'Fictional night syrup').getByText(
      'Recorded late: Given at 2, noted in the morning',
    ),
  ).toBeVisible();

  await doseCard(page, 'Fictional capsule')
    .getByRole('button', { name: 'Taken', exact: true })
    .click();
  const acknowledge = dialog.getByLabel(
    'Asha Kulkarni said they would give this dose. I confirm this already happened.',
  );
  await dialog.getByRole('button', { name: 'Confirm taken' }).click();
  await expect(dialog).toBeVisible();
  expect(state.writes).toHaveLength(1);
  await acknowledge.check();
  await dialog.getByRole('button', { name: 'Confirm taken' }).click();
  await expect(dialog).toHaveCount(0);
  expect(lastWrite(state).body).toEqual({
    status: 'TAKEN',
    actedAt: NOON,
    claimConflictAcknowledged: true,
  });
});

test('a refusal is shown inside the dialog, which stays open with what was typed', async ({
  page,
}) => {
  const state = newState('CAREGIVER', [dose(13, 'Fictional tablet B', '11:30')]);
  await workspace(page, state);
  state.refuseNext = { status: 409, code: 'DOSE_ALREADY_RESOLVED' };
  const dialog = await recordDose(page, 'Skipped', { reason: 'Felt unwell' });
  await expect(dialog.getByRole('alert')).toContainText(/dose already resolved/i);
  await expect(dialog.getByLabel('Reason for skipping')).toHaveValue('Felt unwell');
  // The page's own message area stays empty: the message is where it can be read.
  await expect(page.locator('.toast').filter({ hasText: /resolved/i })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Confirm skipped' }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.writes).toHaveLength(2);
  expect(state.writes[1].key).not.toBe(state.writes[0].key);
});

test('"I\u2019ll give this" tells the others, and can be taken back', async ({ page }) => {
  const state = newState('CAREGIVER', [dose(13, 'Fictional tablet B', '11:30')]);
  await workspace(page, state);
  const card = doseCard(page, 'Fictional tablet B');
  await card.getByRole('button', { name: "I'll give this" }).click();
  await expect(card.getByText('You said you will give this · until 12:05 PM')).toBeVisible();
  expect(lastWrite(state)).toMatchObject({
    method: 'POST',
    path: '/medication-logs/' + id(13) + '/claim',
    body: null,
    ifMatch: '"1"',
  });
  await expect(card.getByRole('button', { name: "I'll give this" })).toHaveCount(0);
  // The dose can still be recorded, and no acknowledgement is asked for one's own word.
  await card.getByRole('button', { name: "I can't after all" }).click();
  await expect(card.getByText(/You said you will give this/)).toHaveCount(0);
  expect(lastWrite(state)).toMatchObject({
    path: '/medication-logs/' + id(13) + '/release',
    ifMatch: '"2"',
  });
  await expect(card.getByRole('button', { name: "I'll give this" })).toBeVisible();
});

test('an admin or family member can correct a recorded dose; a caregiver cannot', async ({
  page,
}) => {
  const state = newState('FAMILY_MEMBER', fullDay());
  await workspace(page, state);
  const card = doseCard(page, 'Fictional tablet A');
  await card.getByRole('button', { name: 'Correct record' }).click();
  const dialog = page.getByRole('dialog', { name: 'Correct dose record' });
  await expect(dialog.getByRole('radio', { name: 'Taken' })).toBeChecked();
  await dialog.getByRole('radio', { name: 'Skipped' }).check();
  await dialog.getByLabel('Reason for skipping').fill('Was not given');
  await dialog.getByLabel('Reason for the correction').fill('Recorded by mistake');
  // It already happened: the calendar stops at today and a later time is refused.
  const day = dialog.getByLabel('Date', { exact: true });
  const recorded = await day.inputValue(),
    hour = await dialog.getByLabel('Hour').inputValue(),
    half = await dialog.getByLabel('AM / PM').inputValue();
  await expect(day).toHaveAttribute('min', '1900-01-01');
  await expect(day).toHaveAttribute('max', await deviceDay(page));
  // A later day is stopped by the browser at the field, before anything is sent.
  await day.fill(await deviceDay(page, 1));
  await dialog.getByRole('button', { name: 'Save correction' }).click();
  expect(await day.evaluate((el) => el.validity.rangeOverflow)).toBe(true);
  await expect(dialog).toBeVisible();
  // Later today is refused in words (11 PM has not come at the test's noon in any time zone).
  await day.fill(await deviceDay(page));
  await dialog.getByLabel('Hour').selectOption('11');
  await dialog.getByLabel('AM / PM').selectOption('PM');
  await dialog.getByRole('button', { name: 'Save correction' }).click();
  await expect(
    dialog.getByText('That time has not come yet. Choose a time that has passed.'),
  ).toBeVisible();
  expect(state.writes).toHaveLength(0);
  await day.fill(recorded);
  await dialog.getByLabel('Hour').selectOption(hour);
  await dialog.getByLabel('AM / PM').selectOption(half);
  await dialog.getByRole('button', { name: 'Save correction' }).click();
  await expect(dialog).toHaveCount(0);
  expect(lastWrite(state)).toMatchObject({
    method: 'POST',
    path: '/medication-logs/' + id(12) + '/correct',
    ifMatch: '"1"',
    body: {
      status: 'SKIPPED',
      actedAt: at('08:05'),
      reason: 'Recorded by mistake',
      skipReason: 'Was not given',
    },
  });
  await expect(card.getByText('Skipped', { exact: true })).toBeVisible();
});

test('a caregiver is not offered corrections, new medicines, edits or stops', async ({ page }) => {
  const state = newState('CAREGIVER', fullDay(), [medicine(21, 'Fictional tablet A')]);
  await workspace(page, state);
  await expect(page.getByRole('button', { name: 'Correct record' })).toHaveCount(0);
  await openMedicines(page);
  await expect(page.getByRole('article', { name: 'Fictional tablet A' })).toBeVisible();
  for (const name of ['New medicine', 'Edit medicine', 'Stop medicine'])
    await expect(page.getByRole('button', { name })).toHaveCount(0);
});

test('a later day shows planned doses, which cannot be recorded', async ({ page }) => {
  const state = newState('FAMILY_MEMBER', fullDay());
  state.planned['2026-12-20'] = [
    {
      medicationId: id(21),
      medicationName: 'Fictional tablet A',
      dosage: '1 tablet',
      instructions: 'With water',
      scheduledAt: '2026-12-20T04:30:00.000Z',
    },
  ];
  await workspace(page, state);
  await expect(doseCard(page, 'Fictional tablet B')).toBeVisible();
  expect(state.plannedQueries).toEqual([]);
  await page.getByLabel('Date', { exact: true }).fill('2026-12-20');
  const card = doseCard(page, 'Fictional tablet A');
  await expect(card.getByText('Planned', { exact: true })).toBeVisible();
  await expect(card.getByText('10:00 AM', { exact: true })).toBeVisible();
  await expect(card.getByRole('button')).toHaveCount(0);
  await expect(page.getByText('No doses on this day.')).toHaveCount(0);
  await expect(page.getByRole('progressbar')).toHaveCount(0);
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(card.getByText('Planned', { exact: true })).toHaveCount(0);
  await expect(doseCard(page, 'Fictional tablet B')).toBeVisible();
});

test('filters stay behind a button and say how many are on', async ({ page }) => {
  const state = newState('CAREGIVER', fullDay(), [medicine(21, 'Fictional tablet A')]);
  await workspace(page, state);
  const toggle = page.getByRole('button', { name: /^Filters/ });
  const phone = page.viewportSize().width <= 740;
  // A wide screen folds them under the button; a phone opens them in a sheet.
  if (phone) await expect(toggle).toHaveAttribute('aria-haspopup', 'dialog');
  else await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByLabel('Status')).toHaveCount(0);
  await toggle.click();
  if (phone) await expect(page.getByRole('dialog', { name: 'Filter doses' })).toBeVisible();
  else await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  // The day is always in time order: no sort choice.
  await expect(page.getByLabel('Sort by')).toHaveCount(0);
  await page.getByLabel('Status').selectOption('MISSED');
  await expect(doseCard(page, 'Fictional night syrup')).toBeVisible();
  await expect(doseCard(page, 'Fictional tablet B')).toHaveCount(0);
  // A filtered list is not the whole day, so no progress line is shown for it.
  await expect(page.getByRole('progressbar')).toHaveCount(0);
  await closeFilters(page);
  await expect(page.getByLabel('Status')).toHaveCount(0);
  await expect(toggle).toHaveText('Filters (1)');
  await openFilters(page);
  await page.getByLabel('Status').selectOption('CANCELLED');
  await expect(page.getByText('No doses match these filters.')).toBeVisible();
  await closeFilters(page);
  await page.getByRole('button', { name: 'Show all doses' }).click();
  await expect(doseCard(page, 'Fictional tablet B')).toBeVisible();
  await expect(page.getByRole('progressbar')).toBeVisible();
  await expect(toggle).toHaveText('Filters');
});

test('a day that cannot be loaded says so instead of looking empty', async ({ page }) => {
  const state = newState('CAREGIVER', fullDay());
  state.dosesFail = true;
  await workspace(page, state);
  await expect(page.getByText('Doses could not be loaded.')).toBeVisible();
  await expect(page.getByText('No doses on this day.')).toHaveCount(0);
});

test('Medicines lists what is prescribed; a stopped medicine is labelled and set apart', async ({
  page,
}) => {
  const state = newState('FAMILY_MEMBER', fullDay(), [
    medicine(21, 'Fictional tablet A'),
    medicine(22, 'Fictional drops', { frequencyType: 'INTERVAL_HOURS', intervalHours: 8 }),
    medicine(23, 'Fictional pain relief', { frequencyType: 'PRN', minIntervalHours: 6 }),
    medicine(24, 'Fictional old syrup', { isActive: false }),
  ]);
  await workspace(page, state);
  await openMedicines(page);
  await expect(page.getByRole('heading', { name: 'Medicines', exact: true })).toBeVisible();
  expect(state.medicineQueries.at(-1)).toMatchObject({ isActive: 'true' });

  const tablet = page.getByRole('article', { name: 'Fictional tablet A' });
  await expect(tablet.getByRole('list', { name: 'Times, Asia/Kolkata time' })).toBeVisible();
  await expect(tablet.getByRole('listitem')).toHaveText(['8:00 AM', '9:00 PM']);
  await expect(tablet.getByText('Active', { exact: true })).toBeVisible();
  await expect(tablet.getByText(/Prescribed by: Fictional clinician · Revision 1/)).toBeVisible();
  await expect(
    page.getByRole('article', { name: 'Fictional drops' }).getByText('Every 8 hours'),
  ).toBeVisible();
  await expect(
    page
      .getByRole('article', { name: 'Fictional pain relief' })
      .getByText('As needed · recorded gap between doses: 6 hours'),
  ).toBeVisible();
  await expect(page.getByRole('article', { name: 'Fictional old syrup' })).toHaveCount(0);

  await page.getByLabel('Status').selectOption('');
  const stopped = page.getByRole('article', { name: 'Fictional old syrup' });
  await expect(stopped.getByText('Stopped', { exact: true })).toBeVisible();
  await expect(stopped.getByRole('button')).toHaveCount(0);
});

test('a new medicine: problems named at their fields, times chosen as chips, then saved', async ({
  page,
}) => {
  const state = newState('FAMILY_MEMBER', fullDay(), []);
  await workspace(page, state);
  await openMedicines(page);
  await expect(page.getByText('No medicines recorded yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Add the first medicine' }).click();
  const form = page.getByRole('dialog', { name: 'New medicine' });
  // A new medicine starts now unless another start is chosen.
  await expect(form.getByRole('group', { name: 'Start (your device timezone)' })).toBeVisible();
  await form.getByRole('button', { name: 'Add medicine' }).click();
  await expect(
    form.getByText('Some details need attention before this can be saved.'),
  ).toBeVisible();
  await expect(form.getByText('Enter the medicine name (up to 200 characters).')).toBeVisible();
  await expect(form.getByText('Add at least one time.')).toBeVisible();
  await expect(form.getByLabel('Medicine name')).toHaveAttribute('aria-invalid', 'true');
  expect(state.writes).toHaveLength(0);

  await form.getByLabel('Medicine name').fill('  Fictional new tablet ');
  await form.getByLabel('Dose', { exact: true }).fill('1 tablet');
  await form.getByLabel('Instructions').fill('After food');
  await form.getByLabel('Prescribed by').fill('Fictional clinician');
  await expect(form.getByRole('radio', { name: 'At set times' })).toBeChecked();
  const times = form.getByRole('group', { name: 'Times each day (Asia/Kolkata time)' });
  await expect(times.getByText('No times chosen yet.')).toBeVisible();
  // One press each for the common times; a pressed one can be taken off again.
  const night = times.getByRole('button', { name: 'Night · 9:00 PM' });
  await night.click();
  await expect(night).toHaveAttribute('aria-pressed', 'true');
  await times.getByRole('button', { name: 'Morning · 8:00 AM' }).click();
  await times.getByRole('button', { name: 'Afternoon · 2:00 PM' }).click();
  await times.getByRole('button', { name: 'Remove 2:00 PM' }).click();
  await expect(times.getByRole('button', { name: 'Afternoon · 2:00 PM' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  // Any other time: hour, minutes, AM or PM.
  await times.getByLabel('Hour').selectOption('6');
  await times.getByLabel('Minutes').selectOption('30');
  await times.getByLabel('AM or PM').selectOption('PM');
  const add = times.getByRole('button', { name: 'Add time' });
  await add.click();
  // The same time cannot be added twice.
  await expect(add).toBeDisabled();
  await expect(times.getByRole('list', { name: 'Chosen times' }).getByRole('listitem')).toHaveText([
    '8:00 AM',
    '6:30 PM',
    '9:00 PM',
  ]);

  await form.getByRole('button', { name: 'Add medicine' }).click();
  await expect(form).toHaveCount(0);
  expect(state.writes).toHaveLength(1);
  expect(lastWrite(state)).toMatchObject({
    method: 'POST',
    path: '/groups/' + groupId + '/medications',
    ifMatch: null,
    body: {
      name: 'Fictional new tablet',
      dosage: '1 tablet',
      instructions: 'After food',
      source: 'Fictional clinician',
      linkedPrescriptionDocId: null,
      endAt: null,
      frequencyType: 'FIXED_TIMES',
      fixedTimes: ['08:00', '18:30', '21:00'],
    },
  });
  // Started "now": the fixed clock's minute.
  expect(lastWrite(state).body.startAt).toBe(NOON);
  await expect(page.getByRole('article', { name: 'Fictional new tablet' })).toBeVisible();
});

test('from an empty day an admin can add a medicine and lands on Medicines', async ({ page }) => {
  const state = newState('PRIMARY_ADMIN', [], []);
  await workspace(page, state);
  await expect(page.getByText('No doses on this day.')).toBeVisible();
  await expect(
    page.getByText('Doses appear here from the medicines recorded for Fictional recipient.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Add a medicine' }).click();
  const form = page.getByRole('dialog', { name: 'New medicine' });
  await form.getByLabel('Medicine name').fill('Fictional drops');
  await form.getByLabel('Dose', { exact: true }).fill('2 drops');
  await form.getByLabel('Instructions').fill('In each eye');
  await form.getByLabel('Prescribed by').fill('Fictional clinician');
  await form.getByRole('radio', { name: 'Every few hours' }).check();
  await form.getByLabel('Hours between doses').fill('0');
  await form.getByRole('button', { name: 'Add medicine' }).click();
  await expect(form.getByText('Enter a whole number of hours from 1 to 168.')).toBeVisible();
  await form.getByLabel('Hours between doses').fill('6');
  await form.getByRole('button', { name: 'Add medicine' }).click();
  await expect(form).toHaveCount(0);
  expect(lastWrite(state).body).toMatchObject({
    frequencyType: 'INTERVAL_HOURS',
    intervalHours: 6,
  });
  expect(lastWrite(state).body).not.toHaveProperty('fixedTimes');
  await expect(page.getByRole('heading', { name: 'Medicines', exact: true })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Fictional drops' })).toBeVisible();
});

test('editing a medicine starts from what is recorded and sends the changed schedule', async ({
  page,
}) => {
  // Started a week before the test day, so an end can be after the start and still in the past.
  const state = newState(
    'FAMILY_MEMBER',
    [],
    [medicine(21, 'Fictional tablet A', { startAt: '2026-12-02T02:30:00.000Z' })],
  );
  await workspace(page, state);
  await openMedicines(page);
  const card = page.getByRole('article', { name: 'Fictional tablet A' });
  await card.getByRole('button', { name: 'Edit medicine' }).click();
  const form = page.getByRole('dialog', { name: 'Edit medicine' });
  await expect(form.getByLabel('Medicine name')).toHaveValue('Fictional tablet A');
  await expect(form.getByRole('list', { name: 'Chosen times' }).getByRole('listitem')).toHaveText([
    '8:00 AM',
    '9:00 PM',
  ]);
  // Closing an untouched form asks nothing.
  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect(form).toHaveCount(0);
  expect(state.writes).toHaveLength(0);

  await card.getByRole('button', { name: 'Edit medicine' }).click();
  await form.getByRole('button', { name: 'Remove 9:00 PM' }).click();
  await form.getByLabel('Dose', { exact: true }).fill('2 tablets');
  // The start may be any day; an end is a plan, so its calendar starts today.
  const start = form.getByRole('group', { name: 'Start (your device timezone)' }),
    end = form.getByRole('group', { name: 'End (optional; leave the date empty for no end)' });
  await expect(start.getByLabel('Date', { exact: true })).toHaveAttribute('min', '1900-01-01');
  await expect(start.getByLabel('Date', { exact: true })).toHaveAttribute('max', '2036-12-31');
  await expect(end.getByLabel('Date', { exact: true })).toHaveAttribute(
    'min',
    await deviceDay(page),
  );
  await end.getByLabel('Date', { exact: true }).fill(await deviceDay(page, -1));
  await form.getByRole('button', { name: 'Save medicine' }).click();
  await expect(form.getByText('Choose today or a later date.')).toBeVisible();
  expect(state.writes).toHaveLength(0);
  await end.getByLabel('Date', { exact: true }).fill('');
  await form.getByRole('button', { name: 'Save medicine' }).click();
  await expect(form).toHaveCount(0);
  expect(lastWrite(state)).toMatchObject({
    method: 'PATCH',
    path: '/medications/' + id(21),
    ifMatch: '"1"',
    body: { dosage: '2 tablets', frequencyType: 'FIXED_TIMES', fixedTimes: ['08:00'] },
  });
  await expect(card.getByRole('listitem')).toHaveText(['8:00 AM']);
  await expect(card.getByText(/Revision 2/)).toBeVisible();
});

test('stopping a medicine asks for the reason in a dialog', async ({ page }) => {
  const state = newState('FAMILY_MEMBER', [], [medicine(21, 'Fictional tablet A')]);
  await workspace(page, state);
  await openMedicines(page);
  const card = page.getByRole('article', { name: 'Fictional tablet A' });
  await card.getByRole('button', { name: 'Stop medicine' }).click();
  const dialog = page.getByRole('dialog', { name: 'Stop medicine' });
  await expect(dialog.getByText(/No further doses are scheduled once it is stopped/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Confirm stop' }).click();
  await expect(dialog).toBeVisible();
  expect(state.writes).toHaveLength(0);
  await dialog.getByLabel('Reason for stopping').fill('  Course finished ');
  await dialog.getByRole('button', { name: 'Confirm stop' }).click();
  await expect(dialog).toHaveCount(0);
  expect(lastWrite(state)).toMatchObject({
    method: 'PATCH',
    path: '/medications/' + id(21) + '/stop',
    ifMatch: '"1"',
    body: { reason: 'Course finished' },
  });
  // Stopped medicines leave the default list of active ones.
  await expect(card).toHaveCount(0);
});

test('an as-needed dose is recorded only after the acknowledgement is ticked', async ({ page }) => {
  const prn = medicine(23, 'Fictional pain relief', { frequencyType: 'PRN', minIntervalHours: 6 });
  const state = newState('CAREGIVER', [], [prn]);
  await workspace(page, state);
  await openMedicines(page);
  await page
    .getByRole('article', { name: 'Fictional pain relief' })
    .getByRole('button', { name: 'Record a dose taken' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Record an as-needed dose' });
  await expect(
    dialog.getByText(
      'Record only a dose that has already been taken. This is not permission to give another dose.',
    ),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Confirm dose taken' }).click();
  await expect(dialog).toBeVisible();
  expect(state.writes).toHaveLength(0);
  await dialog
    .getByLabel(
      'A recorded gap of 6 hours between doses may apply. I understand this is only a record, not a safety check.',
    )
    .check();
  await dialog.getByRole('button', { name: 'Confirm dose taken' }).click();
  await expect(dialog).toHaveCount(0);
  expect(lastWrite(state)).toMatchObject({
    method: 'POST',
    path: '/medications/' + id(23) + '/prn-logs',
    ifMatch: '"1"',
    body: { actedAt: NOON, warningAcknowledged: true },
  });
  // It shows on the day, where it was taken.
  await page
    .getByRole('navigation', { name: 'Medication views' })
    .getByRole('button', { name: 'Doses', exact: true })
    .click();
  await expect(doseCard(page, 'Fictional pain relief').getByText('As needed')).toBeVisible();
});

test('nothing is wider than a phone screen, on either view or in the form', async ({ page }) => {
  const state = newState('FAMILY_MEMBER', fullDay(), [
    medicine(21, 'Fictional tablet with a very long recorded name that has to wrap on a phone'),
  ]);
  await workspace(page, state);
  await page.setViewportSize({ width: 360, height: 780 });
  const fits = () =>
    page.evaluate(
      () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1,
    );
  expect(await fits()).toBe(true);
  await openMedicines(page);
  expect(await fits()).toBe(true);
  await page.getByRole('button', { name: 'Edit medicine' }).click();
  const form = page.getByRole('dialog', { name: 'Edit medicine' });
  await expect(form.getByLabel('Medicine name')).toBeVisible();
  const box = await form.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(361);
  expect(
    await form.evaluate((el) => {
      const body = el.querySelector('.ui-dialog-body');
      return body.scrollWidth <= body.clientWidth + 1;
    }),
  ).toBe(true);
});

const openWeek = (page) =>
  page
    .getByRole('navigation', { name: 'Medication views' })
    .getByRole('button', { name: 'Week', exact: true })
    .click();

test('Week shows the last seven days, a box a day for each medicine, and moves a week at a time', async ({
  page,
}) => {
  const state = newState('PRIMARY_ADMIN', fullDay());
  await workspace(page, state);
  await expect(
    page.getByRole('navigation', { name: 'Medication views' }).getByRole('button'),
  ).toHaveText(['Doses', 'Week', 'Medicines']);
  await openWeek(page);
  await expect(page.getByRole('heading', { name: 'Last 7 days · 3–9 December' })).toBeVisible();
  expect(state.weekQueries.at(-1)).toEqual({ end: day });
  await expect(
    page.getByText(
      '12 of 15 doses taken · 1 missed · 1 skipped · 1 still to come today · 1 as needed',
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    page.getByRole('list', { name: 'What the marks mean' }).getByRole('listitem'),
  ).toHaveText(['Taken', 'Missed', 'Skipped', 'Not yet', /As needed$/]);
  // One card per medicine, a box per day named in words; today's box is marked.
  const metformin = page.locator('.week-medicine').filter({ hasText: 'Metformin 500 mg' });
  await expect(metformin.getByText('After breakfast and after dinner')).toBeVisible();
  await expect(metformin.getByRole('button')).toHaveCount(7);
  await expect(
    metformin.getByRole('button', {
      name: 'Open Saturday 5 December for Metformin: 1 taken, 1 missed',
    }),
  ).toBeVisible();
  const today = metformin.getByRole('button', {
    name: 'Open Wednesday 9 December for Metformin: 1 taken, 1 not yet marked',
  });
  await expect(today).toHaveAttribute('aria-current', 'date');
  await expect(today.locator('.week-mark')).toHaveCount(2);
  const syrup = page.locator('.week-medicine').filter({ hasText: 'Old syrup 10 ml' });
  await expect(syrup.getByText('Stopped', { exact: true })).toBeVisible();
  await expect(
    syrup.getByRole('button', { name: 'Open Friday 4 December for Old syrup: 1 as needed' }),
  ).toBeVisible();

  // Later stops at the week that ends today; Earlier goes back seven days.
  const later = page.getByRole('button', { name: 'Later', exact: true });
  await expect(later).toBeDisabled();
  await page.getByRole('button', { name: 'Earlier', exact: true }).click();
  await expect(page.getByRole('heading', { name: '26 November – 2 December' })).toBeVisible();
  expect(state.weekQueries.at(-1)).toEqual({ end: '2026-12-02' });
  await expect(page.getByText('No medicines in these seven days.')).toBeVisible();
  await expect(
    page.getByText('No doses were planned in these seven days', { exact: true }),
  ).toBeVisible();
  await expect(later).toBeEnabled();
  await later.click();
  await expect(page.getByRole('heading', { name: 'Last 7 days · 3–9 December' })).toBeVisible();
});

test('pressing a day in Week opens that day on the Doses view', async ({ page }) => {
  const state = newState('CAREGIVER', fullDay());
  await workspace(page, state);
  await openWeek(page);
  await page
    .locator('.week-medicine')
    .filter({ hasText: 'Metformin 500 mg' })
    .getByRole('button', { name: /^Open Saturday 5 December/ })
    .click();
  const views = page.getByRole('navigation', { name: 'Medication views' });
  await expect(views.getByRole('button', { name: 'Doses', exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await expect(page.getByRole('heading', { name: 'Sat, 5 Dec 2026' })).toBeVisible();
  await expect.poll(() => state.doseQueries.at(-1)?.date).toBe('2026-12-05');
});

test('a week that could not be loaded says so and can be tried again', async ({ page }) => {
  const state = newState('PRIMARY_ADMIN', fullDay());
  state.weekFail = true;
  await workspace(page, state);
  await openWeek(page);
  await expect(page.getByText('The week could not be loaded.')).toBeVisible();
  await expect(page.locator('.empty-picture[data-picture="failed"]')).toBeVisible();
  state.weekFail = false;
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Last 7 days · 3–9 December' })).toBeVisible();
  await expect(page.locator('.week-medicine')).toHaveCount(2);
});
