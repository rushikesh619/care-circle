import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import { qaDatabase, fixture, baseUrl } from '../../qa/fixtures.mjs';
import { signOut } from '../e2e/shell-actions.mjs';
import { journalHeld, recorder, screenState } from './diag.mjs';

async function accessibleRecovery(page, label) {
  await page.evaluate(axe.source);
  const violations = await page.evaluate(async () => {
    const result = await globalThis.axe.run({
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    });
    return result.violations.map(({ id, impact, nodes }) => ({
      id,
      impact,
      targets: nodes.map((node) => node.target),
    }));
  });
  expect.soft(violations, label + ' accessibility violations').toEqual([]);
}
// DIAGNOSTIC ONLY: runs inside the page from its first moment. Keeps a short log of clicks and
// of handover cards, save bars and messages appearing or leaving, with times since page start.
const pageLog = () => {
  const log = (globalThis.__diagLog = []);
  const at = () => Math.round(globalThis.performance.now());
  const describe = (el) =>
    el instanceof globalThis.Element
      ? el.tagName.toLowerCase() +
        '.' +
        String(el.getAttribute('class') ?? '').split(' ')[0] +
        ':' +
        String(el.textContent ?? '')
          .trim()
          .slice(0, 28) +
        (el.disabled ? '[disabled]' : '') +
        (el.isConnected ? '' : '[detached]')
      : String(el);
  for (const type of ['pointerdown', 'click', 'change'])
    globalThis.addEventListener(type, (e) => log.push([at(), type, describe(e.target)]), true);
  const watched = '.checklist-savebar, .handover-card, .toast';
  new globalThis.MutationObserver((records) => {
    for (const record of records)
      for (const [kind, nodes] of [
        ['added', record.addedNodes],
        ['removed', record.removedNodes],
      ])
        for (const node of nodes) {
          if (!(node instanceof globalThis.Element)) continue;
          const hit = node.matches(watched) ? node : node.querySelector(watched);
          if (hit) log.push([at(), kind, describe(hit)]);
        }
  }).observe(globalThis.document, { childList: true, subtree: true });
};
const journey = async ({ page, context }, testInfo) => {
  test.setTimeout(90000);
  const db = await qaDatabase();
  try {
    const f = await fixture(db);
    // DIAGNOSTIC ONLY, passive: listeners in the test and in the page; nothing is asked of the
    // page between the steps of the journey.
    const rec = recorder(page);
    await page.addInitScript(pageLog);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await page.getByLabel('Email address').fill(f.actors.caregiver.email);
    await page.getByLabel('Password').fill(f.actors.caregiver.password);
    const [login] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().endsWith('/api/v2/auth/login') && response.request().method() === 'POST',
      ),
      page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click(),
    ]);
    expect(login.status(), 'Real login HTTP status (including rate limiting)').toBe(200);
    await expect(page.getByRole('heading', { name: 'Care overview' })).toBeVisible();
    await page.getByRole('button', { name: 'Handovers', exact: true }).click();
    const item = page.getByRole('checkbox', { name: 'Review fictional checklist' });
    await expect(item).not.toBeChecked();
    // Ticks are a local draft; Save sends one batch request.
    const mutationPath = '/api/v2/tasks/' + f.task + '/checklist';
    await item.click();
    await expect(item).toBeChecked();
    expect((await db.collection('tasks').findOne({ _id: f.task })).checklist[0].isDone).toBe(false);
    const [mutation] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().endsWith(mutationPath) && response.request().method() === 'PATCH',
      ),
      page.getByRole('button', { name: 'Save checklist' }).click(),
    ]);
    expect(mutation.status()).toBe(200);
    await expect
      .poll(async () => {
        const task = await db.collection('tasks').findOne({ _id: f.task });
        return task?.checklist[0].isDone;
      })
      .toBe(true);
    await expect(item).toBeChecked();
    rec.mark('reload');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Care overview' })).toBeVisible();
    await page.getByRole('button', { name: 'Handovers', exact: true }).click();
    const reloaded = page.getByRole('checkbox', { name: 'Review fictional checklist' });
    await expect(reloaded).toBeChecked();
    // QA-OFFLINE-01: server commits but the browser loses the response.
    // The route stays for the rest of the journey and lets every later request through. A
    // single-use route ({ times: 1 }) is taken away, and interception switched off, at the very
    // moment the app sends its next request: the health check that follows a lost answer. That
    // request was sometimes held and never answered, so the app waited out its five seconds.
    const pattern = '**' + mutationPath;
    let lost,
      used = false;
    await page.route(pattern, async (route) => {
      if (used) return route.fallback();
      used = true;
      const req = route.request();
      const response = await route.fetch({ maxRetries: 0, maxRedirects: 0 });
      lost = {
        status: response.status(),
        key: req.headers()['idempotency-key'],
        version: req.headers()['if-match'],
        body: req.postData(),
      };
      await route.abort('failed');
    });
    await reloaded.click();
    rec.mark('ticked');
    await page.getByRole('button', { name: 'Save checklist' }).click();
    rec.mark('save-clicked');
    const clicked = rec.at();
    try {
      await expect(
        page.getByText(
          'No confirmation received. Retry the same action from Sync; do not record it again.',
          { exact: true },
        ),
      ).toBeVisible();
      console.log(
        'DIAGLINE ' +
          JSON.stringify({
            journey: testInfo.title.slice(-6),
            project: testInfo.project.name,
            ok: true,
            ms: rec.at() - clicked,
          }),
      );
    } catch (e) {
      // What the screen and the page's own log show at the moment of the failure, and again
      // fifteen seconds later.
      const atFailure = await screenState(page);
      const pageEvents = await page.evaluate(() => globalThis.__diagLog.slice(-70));
      await page.waitForTimeout(15000);
      rec.stop();
      const from = rec.events.findIndex((x) => x[1] === 'mark' && x[2] === 'reload');
      throw new Error(
        'DIAG-JOURNEY ' +
          JSON.stringify({
            project: testInfo.project.name,
            title: testInfo.title.slice(-6),
            lost: lost ?? null,
            atFailure,
            later: await screenState(page),
            journal: await journalHeld(page),
            pageEvents,
            events: rec.events.slice(from).slice(0, 90),
          }) +
          ' :: ' +
          String(e).slice(0, 200),
      );
    }
    rec.stop();
    expect(lost?.status).toBe(200);
    expect(lost?.key).toBeTruthy();
    const stored = await db.collection('tasks').findOne({ _id: f.task });
    expect(stored.version).toBe(3);
    expect(stored.checklist[0].isDone).toBe(false);
    // QA-OFFLINE-03: durable journal survives full browser reload; no automatic replay.
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Unconfirmed request' })).toBeVisible();
    expect((await db.collection('tasks').findOne({ _id: f.task })).version).toBe(3);
    const journal = await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = globalThis.indexedDB.open('carecircle-retry-journal-v1', 1);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        const value = await new Promise((resolve, reject) => {
          const req = db.transaction('journal', 'readonly').objectStore('journal').get('pending');
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        return {
          keys: Object.keys(value).sort(),
          encrypted: value.ciphertext instanceof globalThis.ArrayBuffer,
          nonextractable: value.key.extractable === false,
        };
      } finally {
        db.close();
      }
    });
    expect(journal).toEqual({
      keys: ['ciphertext', 'iv', 'key', 'owner'],
      encrypted: true,
      nonextractable: true,
    });
    const retryButton = page.getByRole('button', { name: 'Retry same request' });
    await expect(retryButton).toBeEnabled();
    await accessibleRecovery(page, 'unconfirmed request');
    await page.screenshot({
      path: testInfo.outputPath('unconfirmed-request.png'),
      animations: 'disabled',
    });
    await retryButton.focus();
    await expect(retryButton).toBeFocused();
    const [retry] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().endsWith(mutationPath) && r.request().method() === 'PATCH',
      ),
      page.keyboard.press('Enter'),
    ]);
    expect(retry.status()).toBe(200);
    expect(retry.request().headers()['idempotency-key'] === lost.key).toBe(true);
    expect(retry.request().headers()['if-match']).toBe(lost.version);
    expect(retry.request().postData() === lost.body).toBe(true);
    await expect(
      page.getByText('No unconfirmed request in this session.', { exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(async () => {
        const db = await new Promise((resolve, reject) => {
          const req = globalThis.indexedDB.open('carecircle-retry-journal-v1', 1);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        try {
          return await new Promise((resolve, reject) => {
            const req = db.transaction('journal', 'readonly').objectStore('journal').count();
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
        } finally {
          db.close();
        }
      }),
    ).toBe(0);
    expect((await db.collection('tasks').findOne({ _id: f.task })).version).toBe(3);
    expect(
      await db
        .collection('idempotency_records')
        .countDocuments({ groupId: f.group, key: lost.key }),
    ).toBe(1);
    await page.getByRole('button', { name: 'Handovers', exact: true }).click();
    await expect(reloaded).not.toBeChecked();
    // QA-OFFLINE-02: real network loss locks live records (Handovers is not kept offline; the
    // read-only offline view covers Overview, Medications and Team); an external authorized
    // update is recovered on reconnect.
    await context.setOffline(true);
    await expect(page.locator('.offline-banner')).toContainText('Offline · read-only');
    await expect(page.getByRole('heading', { name: 'Needs a connection' })).toBeVisible();
    await expect(reloaded).toHaveCount(0);
    await accessibleRecovery(page, 'offline workspace lock');
    await page.screenshot({
      path: testInfo.outputPath('offline-workspace.png'),
      animations: 'disabled',
    });
    // Another device uses the single-item route, which remains supported.
    const itemPath = '/api/v2/tasks/' + f.task + '/checklist/' + f.check;
    const response = await fetch(baseUrl() + itemPath, {
      method: 'PATCH',
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
      headers: {
        Origin: baseUrl(),
        Authorization: 'Bearer ' + f.actors.caregiver.token,
        'Content-Type': 'application/json',
        'Idempotency-Key': randomUUID(),
        'If-Match': '"3"',
      },
      body: JSON.stringify({
        assignmentVersion: 1,
        isDone: true,
        clientOccurredAt: new Date().toISOString(),
      }),
    });
    expect(response.status).toBe(200);
    await context.setOffline(false);
    await expect(reloaded).toBeChecked({ timeout: 15000 });
    expect((await db.collection('tasks').findOne({ _id: f.task })).version).toBe(4);
    await accessibleRecovery(page, 'reconnected workspace');
    await page.screenshot({
      path: testInfo.outputPath('reconnected-workspace.png'),
      animations: 'disabled',
    });
    const [logout] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().endsWith('/api/v2/auth/logout') && r.request().method() === 'POST',
      ),
      signOut(page),
    ]);
    expect(logout.status(), 'Real logout HTTP status').toBe(204);
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  } finally {
    await context.setOffline(false);
    await mongoose.disconnect();
  }
};
test('real login, handover mutation, persisted state, reload and logout', journey);
// DIAGNOSTIC ONLY: the same journey five more times, spaced out so the sign-in limit holds.
for (const copy of [1, 2, 3, 4, 5, 6, 7, 8])
  test('journey diagnostic copy ' + copy, async ({ page, context }, testInfo) => {
    test.setTimeout(90000);
    await new Promise((resolve) => setTimeout(resolve, 12000));
    await journey({ page, context }, testInfo);
  });

test('QA-ORDER-01 delayed older snapshot cannot replace newer authorized state', async ({
  page,
  context,
}) => {
  test.setTimeout(60000);
  const db = await qaDatabase();
  let releaseOld;
  const oldGate = new Promise((resolve) => {
    releaseOld = resolve;
  });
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
    expect(login.status()).toBe(200);
    await expect(page.getByRole('heading', { name: 'Care overview' })).toBeVisible();
    await page.getByRole('button', { name: 'Handovers', exact: true }).click();
    const item = page.getByRole('checkbox', { name: 'Review fictional checklist' });
    await expect(item).not.toBeChecked();
    const snapshotPath = '/api/v2/groups/' + f.group + '/snapshot';
    let captured;
    await page.route(
      '**' + snapshotPath,
      async (route) => {
        const response = await route.fetch({ maxRetries: 0, maxRedirects: 0 });
        const json = await response.json();
        captured = {
          status: response.status(),
          version: json.tasks.find((t) => t.id === String(f.task)).version,
        };
        await oldGate;
        await route.fulfill({
          response,
          headers: { ...response.headers(), 'x-qa-delayed-snapshot': 'true' },
        });
      },
      { times: 1 },
    );
    await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('focus')));
    await expect.poll(() => captured).toEqual({ status: 200, version: 1 });
    const mutation = await fetch(baseUrl() + '/api/v2/tasks/' + f.task + '/checklist/' + f.check, {
      method: 'PATCH',
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
      headers: {
        Origin: baseUrl(),
        Authorization: 'Bearer ' + f.actors.caregiver.token,
        'Content-Type': 'application/json',
        'Idempotency-Key': randomUUID(),
        'If-Match': '"1"',
      },
      body: JSON.stringify({
        assignmentVersion: 1,
        isDone: true,
        clientOccurredAt: new Date().toISOString(),
      }),
    });
    expect(mutation.status).toBe(200);
    await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('focus')));
    await expect(item).toBeChecked();
    const oldResponse = page.waitForResponse(
      (r) => r.url().endsWith(snapshotPath) && r.headers()['x-qa-delayed-snapshot'] === 'true',
    );
    releaseOld();
    const delivered = await oldResponse;
    expect(delivered.status()).toBe(200);
    await delivered.finished();
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve)),
        ),
    );
    await expect(item).toBeChecked();
    expect((await db.collection('tasks').findOne({ _id: f.task })).version).toBe(2);
    await context.setOffline(true);
    await expect(page.getByRole('heading', { name: 'Workspace unavailable' })).toBeVisible();
    await expect(item).toHaveCount(0);
    await context.setOffline(false);
    await expect(item).toBeChecked({ timeout: 15000 });
    const [logout] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().endsWith('/api/v2/auth/logout') && r.request().method() === 'POST',
      ),
      signOut(page),
    ]);
    expect(logout.status(), 'Real logout HTTP status').toBe(204);
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  } finally {
    releaseOld();
    await context.setOffline(false);
    await mongoose.disconnect();
  }
});
