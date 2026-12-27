// QA-UI-06 dark mode (UI/UX step 25): the real app on a device set to dark, checked with the
// same accessibility rules as the light journeys, colour contrast included. Then the choice in
// Settings → Appearance overrides the device and is kept after a reload.
import { expect, test } from '@playwright/test';
import mongoose from 'mongoose';
import { fixture, qaDatabase } from '../../qa/fixtures.mjs';
import { goTo, openSettings, signOut } from '../e2e/shell-actions.mjs';
import { accessible } from './accessibility.mjs';

const theme = (page) => page.evaluate(() => globalThis.document.documentElement.dataset.theme);
const canvas = (page) =>
  page.evaluate(
    () => globalThis.getComputedStyle(globalThis.document.documentElement).backgroundColor,
  );

test('QA-UI-06 dark mode follows the device, passes the accessibility checks and can be chosen', async ({
  page,
}, testInfo) => {
  test.setTimeout(90000);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  expect(await theme(page)).toBe('dark');
  await accessible(page, 'sign in, dark');
  await page.screenshot({ path: testInfo.outputPath('sign-in-dark.png'), animations: 'disabled' });
  const db = await qaDatabase();
  try {
    const f = await fixture(db);
    await page.getByLabel('Email address').fill(f.actors.caregiver.email);
    await page.getByLabel('Password').fill(f.actors.caregiver.password);
    await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
    const dismiss = page.getByRole('button', { name: 'Dismiss notification' });
    if (await dismiss.count()) await dismiss.first().click();
    await expect(dismiss).toHaveCount(0);
    for (const tab of ['Overview', 'Handovers', 'Medications', 'Vault', 'Timeline', 'Team']) {
      await goTo(page, tab);
      await expect(
        page.getByRole('heading', {
          name: tab === 'Overview' ? 'Today' : tab,
          exact: true,
          level: 1,
        }),
      ).toBeVisible();
      await accessible(page, tab + ', dark');
      await page.screenshot({
        path: testInfo.outputPath(tab + '-dark.png'),
        animations: 'disabled',
        fullPage: true,
      });
    }
    await page.getByRole('button', { name: 'SOS: emergency details' }).click();
    const emergency = page.getByRole('dialog', { name: 'Emergency' });
    await expect(emergency.getByRole('heading', { name: 'Call for help' })).toBeVisible();
    await accessible(page, 'Emergency view, dark');
    await page.screenshot({
      path: testInfo.outputPath('Emergency-dark.png'),
      animations: 'disabled',
    });
    await page.keyboard.press('Escape');
    await expect(emergency).toHaveCount(0);

    // The choice in Settings wins over the device and stays after a reload.
    await openSettings(page, 'Appearance');
    await expect(page.getByRole('radio', { name: 'Same as device' })).toBeChecked();
    await accessible(page, 'Settings: Appearance, dark');
    const dark = await canvas(page);
    await page.getByRole('radio', { name: 'Light' }).check();
    expect(await theme(page)).toBe('light');
    expect(await canvas(page)).not.toBe(dark);
    await page.evaluate(() => globalThis.location.reload());
    await expect(page.getByRole('radio', { name: 'Light' })).toBeChecked();
    expect(await theme(page)).toBe('light');
    await page.getByRole('radio', { name: 'Same as device' }).check();
    expect(await theme(page)).toBe('dark');
    await signOut(page);
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  } finally {
    await mongoose.disconnect();
  }
});
