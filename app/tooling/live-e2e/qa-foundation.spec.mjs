import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import mongoose from 'mongoose';
import { fixture, qaDatabase } from '../../qa/fixtures.mjs';

async function accessible(page, label) {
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

test('QA-UI-01 signed-out keyboard navigation and accessibility', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await page.getByLabel('Test email').focus();
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Password')).toBeFocused();
  await accessible(page, 'sign in');
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await accessible(page, 'registration');
});

test('QA-VIS-01 signed-out reference screenshots require baseline review', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect.soft(page).toHaveScreenshot('sign-in.png', { animations: 'disabled' });
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await expect.soft(page).toHaveScreenshot('registration.png', { animations: 'disabled' });
});

test('QA-UI-02 real caregiver workspace journeys, accessibility and responsive layout', async ({
  page,
}, testInfo) => {
  const db = await qaDatabase();
  try {
    const f = await fixture(db);
    await page.goto('/');
    await page.getByLabel('Test email').fill(f.actors.caregiver.email);
    await page.getByLabel('Password').fill(f.actors.caregiver.password);
    await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Care overview' })).toBeVisible();
    const nav = page.getByRole('navigation', { name: 'Care workspace' });
    for (const tab of [
      'Overview',
      'Handovers',
      'Medications',
      'Vault',
      'Timeline',
      'Team',
      'Notifications',
      'Sync',
    ]) {
      const button = nav.getByRole('button', { name: tab, exact: true });
      await button.click();
      await expect(button).toHaveAttribute('aria-current', 'page');
      await expect(
        page.getByRole('heading', {
          name: tab === 'Overview' ? 'Care overview' : tab,
          exact: true,
        }),
      ).toBeVisible();
      await accessible(page, tab);
      const overflow = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth + 1,
      );
      expect.soft(overflow, tab + ' horizontal overflow').toBe(false);
      await page.screenshot({ path: testInfo.outputPath(tab + '.png'), animations: 'disabled' });
    }
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  } finally {
    await mongoose.disconnect();
  }
});
