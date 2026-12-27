import { expect, test } from '@playwright/test';
import mongoose from 'mongoose';
import { fixture, qaDatabase } from '../../qa/fixtures.mjs';
import { signOut } from '../e2e/shell-actions.mjs';
import { accessible } from './accessibility.mjs';

// The offline app shell and the emergency details kept on the device, against the built app and
// the real server. This is the one journey that lets the service worker run.
test.use({ serviceWorkers: 'allow' });

/** Paths held by the offline shell. */
const shellFiles = (page) =>
  page.evaluate(async () => {
    const cache = await globalThis.caches.open('ovi-shell-v1');
    return (await cache.keys()).map((request) => new URL(request.url).pathname).sort();
  });
/** How many care circles have emergency details stored on the device. */
const cardsStored = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = globalThis.indexedDB.open('carecircle-emergency-card-v1', 1);
        // Same shape the app creates, so looking never leaves a database the app cannot use.
        open.onupgradeneeded = () => open.result.createObjectStore('cards');
        open.onerror = () => reject(new Error('Device storage unavailable'));
        open.onsuccess = () => {
          const db = open.result,
            count = db.transaction('cards', 'readonly').objectStore('cards').count();
          count.onerror = () => reject(new Error('Device storage read failed'));
          count.onsuccess = () => {
            db.close();
            resolve(count.result);
          };
        };
      }),
  );
const overflows = (page) =>
  page.evaluate(
    () =>
      globalThis.document.documentElement.scrollWidth >
      globalThis.document.documentElement.clientWidth,
  );

test('QA-UI-05 with no connection the app opens and shows the emergency details saved on the device', async ({
  page,
  context,
}) => {
  const db = await qaDatabase();
  try {
    const f = await fixture(db);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    // The shell is stored by the first visit: the page, its script and styles, and the logo.
    await page.waitForFunction(() => !!globalThis.navigator.serviceWorker.controller);
    await expect.poll(() => shellFiles(page)).toContain('/');
    const files = await shellFiles(page);
    expect(files.some((path) => /^\/assets\/[^/]+\.js$/.test(path))).toBe(true);
    expect(files.some((path) => /^\/assets\/[^/]+\.css$/.test(path))).toBe(true);
    expect(files).toContain('/boot.css');
    expect(files).toContain('/ovi-mark.svg');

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
    await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
    await expect.poll(() => cardsStored(page)).toBe(1);

    // No connection: the page still opens, from the stored shell, without a session.
    await context.setOffline(true);
    const reloaded = await page.reload();
    expect(reloaded?.fromServiceWorker(), 'The page came from the offline shell').toBe(true);
    const panel = page.getByRole('region', { name: 'Emergency details saved on this device' });
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('Ovi cannot reach the server, so you are not signed in.');
    // The logo is part of the stored shell too.
    await expect
      .poll(() =>
        page.locator('.brand-logo').evaluate((img) => img.complete && img.naturalWidth > 0),
      )
      .toBe(true);
    await accessible(page, 'sign-in screen with saved emergency details');
    expect.soft(await overflows(page), 'Sign-in screen horizontal overflow').toBe(false);

    await panel.getByRole('button', { name: /^SOS: emergency details for / }).click();
    const emergency = page.getByRole('dialog', { name: 'Emergency' });
    await expect(emergency.getByText('Saved on this device · last synced')).toBeVisible();
    await expect(emergency.getByRole('heading', { name: 'Call for help' })).toBeVisible();
    await accessible(page, 'saved emergency details');
    expect.soft(await overflows(page), 'Saved emergency details horizontal overflow').toBe(false);
    await emergency.getByRole('button', { name: 'Close' }).click();
    await expect(emergency).toHaveCount(0);

    // Only the shell is ever stored by the worker: no API answer, no health answer.
    const stored = await shellFiles(page);
    expect(
      stored.filter(
        (path) =>
          path !== '/' &&
          !path.startsWith('/assets/') &&
          !/^\/[^/]+\.(css|svg|png|ico)$/.test(path),
      ),
    ).toEqual([]);

    // The connection returns: the session is restored without a reload, and signing out
    // removes the saved details from the device.
    await context.setOffline(false);
    await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('online')));
    await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible({
      timeout: 20000,
    });
    await signOut(page);
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await expect.poll(() => cardsStored(page)).toBe(0);
    await expect(panel).toHaveCount(0);
  } finally {
    await mongoose.disconnect();
  }
});
