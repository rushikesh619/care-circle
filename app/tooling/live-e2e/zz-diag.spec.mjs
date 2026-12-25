// DIAGNOSTIC ONLY (branch qa/diag-lost-confirmation, not for merge). Repeats the step of the
// journey "real login, handover mutation, persisted state, reload and logout" that fails now and
// then: after a reload, a checklist save whose answer is lost must show "No confirmation
// received" within five seconds.
import { expect, test } from '@playwright/test';
import mongoose from 'mongoose';
import { fixture, qaDatabase } from '../../qa/fixtures.mjs';
import { pace, readSummary, recorder, saveSummary, screenState } from './diag.mjs';

const MESSAGE =
  'No confirmation received. Retry the same action from Sync; do not record it again.';
const ROUNDS = 14;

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
        await expect
          .poll(
            async () =>
              (await db.collection('tasks').findOne({ _id: f.task }))?.checklist[0].isDone,
          )
          .toBe(true);
        await expect(item).toBeChecked();
        // Odd rounds reload at once, as the journey does; even rounds give the page a second
        // first, to see whether the timing of the reload matters.
        if (round % 2 === 0) await page.waitForTimeout(1500);
        row.reloadGap = round % 2 === 0 ? 'late' : 'at once';
        await page.reload();
        await expect(page.getByRole('heading', { name: 'Care overview' })).toBeVisible();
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
    gap: row.reloadGap,
    ok: row.ok,
    ms: row.shownAfterMs,
    marks: (row.marks ?? []).map((m) => m[0] + ':' + m[2] + (m[3] === undefined ? '' : '=' + m[3])),
  }));
  expect(false, 'DIAG-SUMMARY ' + JSON.stringify(brief)).toBe(true);
});
