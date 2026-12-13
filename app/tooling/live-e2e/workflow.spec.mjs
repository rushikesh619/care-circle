import { expect, test } from '@playwright/test';
import mongoose from 'mongoose';
import { qaDatabase, fixture } from '../../qa/fixtures.mjs';

test('real login, handover mutation, persisted state, reload and logout', async ({ page }) => {
  const db = await qaDatabase();
  try {
    const f = await fixture(db);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await page.getByLabel('Test email').fill(f.actors.caregiver.email);
    await page.getByLabel('Password').fill(f.actors.caregiver.password);
    await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Care overview' })).toBeVisible();
    await page.getByRole('button', { name: 'Handovers', exact: true }).click();
    const item = page.getByRole('checkbox', { name: 'Review fictional checklist' });
    await expect(item).not.toBeChecked();
    await item.check();
    await expect
      .poll(async () => {
        const task = await db.collection('tasks').findOne({ _id: f.task });
        return task?.checklist[0].isDone;
      })
      .toBe(true);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Care overview' })).toBeVisible();
    await page.getByRole('button', { name: 'Handovers', exact: true }).click();
    await expect(page.getByRole('checkbox', { name: 'Review fictional checklist' })).toBeChecked();
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  } finally {
    await mongoose.disconnect();
  }
});
