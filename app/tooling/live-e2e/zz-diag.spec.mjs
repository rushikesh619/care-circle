// DIAGNOSTIC ONLY (branch qa/diag-lost-confirmation, not for merge). Repeats the step of the
// journey "real login, handover mutation, persisted state, reload and logout" that fails now and
// then: after a reload, a checklist save whose answer is lost must show "No confirmation
// received" within five seconds.
import { expect, test } from '@playwright/test';
import mongoose from 'mongoose';
import { fixture, qaDatabase } from '../../qa/fixtures.mjs';
import {
  journalHeld,
  pace,
  readSummary,
  recorder,
  saveSummary,
  screenState,
} from './diag.mjs';

const MESSAGE =
  'No confirmation received. Retry the same action from Sync; do not record it again.';
const ROUNDS = 15;

test.describe.configure({ mode: 'serial', retries: 0 });

test('diag 00 wait for the sign-in limit to reset', async () => {
  test.setTimeout(90000);
  await new Promise((resolve) => setTimeout(resolve, 62000));
});

for (let round = 1; round <= ROUNDS; round++)
  test(
    'diag ' + String(round).padStart(2, '0') + ' lost confirmation after reload',
    async ({ page }, testInfo) => {
      test.setTimeout(90000);
      await pace(8000);
      const db = await qaDatabase();
      const row = { project: testInfo.project.name, round };
      try {
        const f = await fixture(db);
        await page.goto('/');
        await page.getByLabel('Email address').fill(f.actors.caregiver.email);
        await page.getByLabel('Password').fill(f.actors.caregiver.password);
        const [login] = await Promise.all([
          page.waitForResponse(
            (r) => r.url().endsWith('/api/v2/auth/login') && r.request().method() === 'POST',
          ),
          page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click(),
        ]);
        expect(login.status(), 'login status').toBe(200);
        await expect(page.getByRole('heading', { name: 'Care overview' })).toBeVisible();
        await page.getByRole('button', { name: 'Handovers', exact: true }).click();
        const item = page.getByRole('checkbox', { name: 'Review fictional checklist' });
        await expect(item).not.toBeChecked();
        const mutationPath = '/api/v2/tasks/' + f.task + '/checklist';
        await item.click();
        const [mutation] = await Promise.all([
          page.waitForResponse(
            (r) => r.url().endsWith(mutationPath) && r.request().method() === 'PATCH',
          ),
          page.getByRole('button', { name: 'Save checklist' }).click(),
        ]);
        expect(mutation.status()).toBe(200);
        // Three kinds of round. 'journey' reloads as the journey does: after reading the database
        // and seeing the tick. 'late' waits 1.5 seconds more. 'early' reloads the moment the
        // answer arrives, before the page can have tidied up its saved request.
        const kind = ['journey', 'late', 'early'][round % 3];
        row.kind = kind;
        if (kind !== 'early') {
          await expect
            .poll(
              async () =>
                (await db.collection('tasks').findOne({ _id: f.task }))?.checklist[0].isDone,
            )
            .toBe(true);
          await expect(item).toBeChecked();
        }
        if (kind === 'late') await page.waitForTimeout(1500);
        await page.addInitScript(() => {
          globalThis.__diagFocus = [];
          for (const name of ['focus', 'blur', 'online', 'offline'])
            globalThis.addEventListener(name, () =>
              globalThis.__diagFocus.push(name + '@' + Math.round(globalThis.performance.now())),
            );
        });
        const start = recorder(page);
        await page.reload();
        const heading = page.locator('h1');
        await expect(heading).toHaveText(/^(Care overview|Sync)$/, { timeout: 15000 });
        row.afterReload = await heading.textContent();
        await page.waitForTimeout(300);
        start.stop();
        const paths = start.events.filter((e) => e[1] === 'req').map((e) => e[2] + ' ' + e[3]);
        row.groupLoads = paths.filter((x) => x === 'GET /groups').length;
        row.snapshotLoads = paths.filter((x) => x.endsWith('/snapshot')).length;
        row.refreshes = paths.filter((x) => x === 'POST /auth/refresh').length;
        row.windowEvents = await page.evaluate(() => globalThis.__diagFocus);
        row.journal = await journalHeld(page);
        if (row.afterReload !== 'Care overview') {
          // The saved request came back as "Unconfirmed request": what the app is designed to do
          // when the reload beat the tidy-up.
          row.ok = true;
          row.outcome = 'restored as unconfirmed';
          saveSummary(row);
          console.log('DIAGLINE ' + JSON.stringify(row));
          return;
        }
        await page.getByRole('button', { name: 'Handovers', exact: true }).click();
        const reloaded = page.getByRole('checkbox', { name: 'Review fictional checklist' });
        await expect(reloaded).toBeChecked();

        const rec = recorder(page);
        await page.route(
          '**' + mutationPath,
          async (route) => {
            rec.mark('handler-start');
            try {
              const response = await route.fetch({ maxRetries: 0, maxRedirects: 0 });
              rec.mark('server-answered', response.status());
              await route.abort('failed');
              rec.mark('aborted');
            } catch (e) {
              rec.mark('handler-error', String(e).slice(0, 200));
              throw e;
            }
          },
          { times: 1 },
        );
        await reloaded.click();
        rec.mark('ticked');
        row.beforeSave = await screenState(page);
        await page.getByRole('button', { name: 'Save checklist' }).click();
        rec.mark('save-clicked');
        const clicked = rec.at();
        const toast = page.getByText(MESSAGE, { exact: true });
        let shownAfter = null;
        try {
          await expect(toast).toBeVisible({ timeout: 5000 });
          shownAfter = rec.at() - clicked;
        } catch {
          // Late, or never: wait longer to tell the two apart.
          try {
            await expect(toast).toBeVisible({ timeout: 25000 });
            shownAfter = rec.at() - clicked;
          } catch {
            shownAfter = null;
          }
        }
        rec.stop();
        row.shownAfterMs = shownAfter;
        row.ok = shownAfter !== null && shownAfter <= 5000;
        row.toasts = (await screenState(page)).toasts;
        if (!row.ok) {
          row.screen = await screenState(page);
          row.events = rec.events.slice(0, 80);
          row.task = await db
            .collection('tasks')
            .findOne({ _id: f.task }, { projection: { version: 1, 'checklist.isDone': 1 } });
        } else row.marks = rec.events.filter((e) => e[1] === 'mark');
        saveSummary(row);
      console.log('DIAGLINE ' + JSON.stringify(row));
        expect(row.ok, 'DIAG ' + JSON.stringify(row)).toBe(true);
      } finally {
        await mongoose.disconnect();
      }
    },
  );

test('diag 99 summary (always reported)', async ({ page }, testInfo) => {
  expect(page.url()).toBeTruthy();
  const rows = readSummary().filter((row) => row.project === testInfo.project.name);
  const brief = rows.map((row) => ({
    round: row.round,
    kind: row.kind,
    after: row.afterReload,
    groups: row.groupLoads,
    journal: row.journal,
    win: row.windowEvents,
    ok: row.ok,
    ms: row.shownAfterMs,
    marks: (row.marks ?? []).map((m) => m[0] + ':' + m[2] + (m[3] === undefined ? '' : '=' + m[3])),
  }));
  expect(false, 'DIAG-SUMMARY ' + JSON.stringify(brief)).toBe(true);
});
