import { expect, test } from '@playwright/test';
import mongoose from 'mongoose';
import { fixture, qaDatabase } from '../../qa/fixtures.mjs';
import { goTo, openSettings, signOut } from '../e2e/shell-actions.mjs';
import { accessible } from './accessibility.mjs';

test('QA-UI-01 signed-out keyboard navigation and accessibility', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await page.getByLabel('Email address').focus();
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Password')).toBeFocused();
  await accessible(page, 'sign in');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await accessible(page, 'registration');
});

test('QA-VIS-01 signed-out reference screenshots require baseline review', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect.soft(page).toHaveScreenshot('sign-in.png', { animations: 'disabled' });
  await page.getByRole('button', { name: 'Create an account' }).click();
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await expect.soft(page).toHaveScreenshot('registration.png', { animations: 'disabled' });
});

test('QA-UI-02 real caregiver workspace journeys, accessibility and responsive layout', async ({
  page,
}, testInfo) => {
  // Many screens, each with its own accessibility run.
  test.setTimeout(60000);
  const db = await qaDatabase();
  try {
    const f = await fixture(db);
    await page.goto('/');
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
    const nav = page.getByRole('navigation', { name: 'Care workspace' });
    // Capture content without temporary sign-in toasts obscuring the mobile header.
    const dismiss = page.getByRole('button', { name: 'Dismiss notification' });
    if (await dismiss.count()) await dismiss.first().click();
    await expect(dismiss).toHaveCount(0);
    for (const tab of ['Overview', 'Handovers', 'Medications', 'Vault', 'Timeline', 'Team']) {
      // On a phone Timeline and Team are behind "More", which is then the marked item.
      await goTo(page, tab);
      const button = nav.getByRole('button', { name: tab, exact: true });
      if (await button.isVisible()) await expect(button).toHaveAttribute('aria-current', 'page');
      else
        await expect(nav.getByRole('button', { name: 'More', exact: true })).toHaveAttribute(
          'aria-current',
          'true',
        );
      await expect(
        page.getByRole('heading', {
          name: tab === 'Overview' ? 'Today' : tab,
          exact: true,
          level: 1,
        }),
      ).toBeVisible();
      await accessible(page, tab);
      const overflow = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth + 1,
      );
      expect.soft(overflow, tab + ' horizontal overflow').toBe(false);
      await page.screenshot({
        path: testInfo.outputPath(tab + '.png'),
        animations: 'disabled',
        fullPage: true,
      });
    }
    // Sync is a chip in the header that opens a drawer, not a page in the menu.
    await expect(nav.getByRole('button', { name: 'Sync', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Sync: Saved' }).click();
    const sync = page.getByRole('dialog', { name: 'Sync' });
    await expect(sync.getByText('Everything is saved.')).toBeVisible();
    await accessible(page, 'Sync drawer');
    await page.screenshot({ path: testInfo.outputPath('Sync.png'), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await expect(sync).toHaveCount(0);
    // The Emergency view behind the SOS button.
    await page.getByRole('button', { name: 'SOS: emergency details' }).click();
    const emergency = page.getByRole('dialog', { name: 'Emergency' });
    await expect(emergency.getByRole('heading', { name: 'Call for help' })).toBeVisible();
    await accessible(page, 'Emergency view');
    expect
      .soft(
        await emergency
          .locator('.ui-dialog-body')
          .evaluate((body) => body.scrollWidth > body.clientWidth + 1),
        'Emergency view horizontal overflow',
      )
      .toBe(false);
    await page.screenshot({ path: testInfo.outputPath('Emergency.png'), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await expect(emergency).toHaveCount(0);
    // Handovers: the card's menu, the details panel and the completion dialog.
    await nav.getByRole('button', { name: 'Handovers', exact: true }).click();
    await page.getByRole('button', { name: 'More actions for Synthetic QA handover' }).click();
    await expect(
      page.getByRole('menu', { name: 'Handover actions' }).getByRole('menuitem'),
    ).toHaveText(['Add note', 'Decline']);
    await page.keyboard.press('Escape');
    for (const [open, name, shows] of [
      ['View details of Synthetic QA handover', 'Handover details', 'Review fictional checklist'],
      ['Complete', 'Complete handover', 'Outcome summary'],
    ]) {
      await page.getByRole('button', { name: open, exact: true }).click();
      const panel = page.getByRole('dialog', { name, exact: true });
      await expect(panel.getByText(shows).first()).toBeVisible();
      await accessible(page, name);
      expect
        .soft(
          await panel
            .locator('.ui-dialog-body')
            .evaluate((body) => body.scrollWidth > body.clientWidth + 1),
          name + ' horizontal overflow',
        )
        .toBe(false);
      await page.screenshot({ path: testInfo.outputPath(name + '.png'), animations: 'disabled' });
      await page.keyboard.press('Escape');
      await expect(panel).toHaveCount(0);
    }
    // The Notifications page opens from the header bell, not from the sidebar.
    await page.getByRole('button', { name: 'Recent notifications' }).click();
    const recent = page.getByRole('dialog', { name: 'Recent notifications' });
    await expect(recent.getByRole('button', { name: 'See all notifications' })).toBeVisible();
    await accessible(page, 'recent notifications panel');
    await recent.getByRole('button', { name: 'See all notifications' }).click();
    await expect(page.getByRole('heading', { name: 'Notifications', exact: true })).toBeVisible();
    await expect(nav.getByRole('button', { name: 'Notifications', exact: true })).toHaveCount(0);
    await accessible(page, 'Notifications');
    expect
      .soft(
        await page.evaluate(
          () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth + 1,
        ),
        'Notifications horizontal overflow',
      )
      .toBe(false);
    await page.screenshot({
      path: testInfo.outputPath('Notifications.png'),
      animations: 'disabled',
      fullPage: true,
    });
    // The header's lists and the Settings page are checked the same way as the tabs.
    await page.getByRole('button', { name: /^Select care recipient/ }).click();
    await expect(page.getByRole('menu', { name: 'Care circles' })).toBeVisible();
    await accessible(page, 'care circle list');
    await page.keyboard.press('Escape');
    await openSettings(page);
    for (const section of [
      'Profile',
      'Appearance',
      'Account security',
      'Notification settings',
      'Privacy and data',
    ]) {
      await page
        .getByRole('navigation', { name: 'Settings sections' })
        .getByRole('button', { name: section, exact: true })
        .click();
      await expect(page.getByRole('heading', { name: section, exact: true })).toBeVisible();
      await accessible(page, 'Settings: ' + section);
      const overflow = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth + 1,
      );
      expect.soft(overflow, 'Settings: ' + section + ' horizontal overflow').toBe(false);
    }
    await page.getByRole('button', { name: 'Account menu' }).click();
    await expect(page.getByRole('menu', { name: 'Account' })).toBeVisible();
    await accessible(page, 'account menu');
    await page.keyboard.press('Escape');
    await signOut(page);
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  } finally {
    await mongoose.disconnect();
  }
});

test('QA-UI-03 real medication acknowledgement persists and survives reload', async ({ page }) => {
  const db = await qaDatabase();
  try {
    const f = await fixture(db);
    await page.goto('/');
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
    await page.getByRole('button', { name: 'Medications', exact: true }).click();
    // Taken opens one dialog with the reminder; nothing is recorded until it is confirmed.
    await page.getByRole('button', { name: 'Taken', exact: true }).click();
    const record = page.getByRole('dialog', { name: 'Record dose as taken' });
    await expect(
      record.getByText('Record only an action that already happened', { exact: false }),
    ).toBeVisible();
    expect((await db.collection('medication_logs').findOne({ _id: f.dose })).status).not.toBe(
      'TAKEN',
    );
    await accessible(page, 'record dose dialog');
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().endsWith('/medication-logs/' + f.dose + '/ack') &&
          r.request().method() === 'POST',
      ),
      record.getByRole('button', { name: 'Confirm taken' }).click(),
    ]);
    expect(response.status()).toBe(200);
    await expect
      .poll(async () => (await db.collection('medication_logs').findOne({ _id: f.dose }))?.status)
      .toBe('TAKEN');
    // The reload comes back to Medications, by its address (UI/UX step 19).
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Medications' })).toBeVisible();
    const recorded = page
      .getByRole('article')
      .filter({ has: page.getByRole('heading', { name: 'Synthetic regimen', exact: true }) })
      .filter({ has: page.getByText('Taken', { exact: true }) });
    await expect(recorded).toBeVisible();
    await expect(recorded.getByRole('button', { name: 'Taken', exact: true })).toHaveCount(0);
    await accessible(page, 'medication acknowledged');
    // The Week view reads the real seven-day summary: the dose just recorded shows as taken today.
    await page
      .getByRole('navigation', { name: 'Medication views' })
      .getByRole('button', { name: 'Week', exact: true })
      .click();
    await expect(page.getByRole('heading', { name: /^Last 7 days · / })).toBeVisible();
    await expect(page.getByText(/^1 of \d+ doses? taken/)).toBeVisible();
    await expect(page.locator('.week-day[aria-current="date"] .mark-taken').first()).toBeVisible();
    await accessible(page, 'week view');
    expect(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1,
      ),
      'week view fits the screen',
    ).toBe(true);
    // The other view of the page: what is prescribed.
    await page
      .getByRole('navigation', { name: 'Medication views' })
      .getByRole('button', { name: 'Medicines', exact: true })
      .click();
    await expect(page.getByRole('heading', { name: 'Medicines', exact: true })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Loading medicines' })).toHaveCount(0);
    await accessible(page, 'medicines view');
    expect(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1,
      ),
      'medicines view fits the screen',
    ).toBe(true);
  } finally {
    await mongoose.disconnect();
  }
});
test('QA-UI-04 live account privacy intake persists with keyboard accessibility', async ({
  page,
}) => {
  const db = await qaDatabase();
  try {
    const f = await fixture(db);
    await page.goto('/');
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
    await openSettings(page, 'Privacy and data');
    await expect(page.getByRole('heading', { name: 'Privacy requests' })).toBeVisible();
    await page.getByLabel('Request type').selectOption('ACCESS');
    const submit = page.getByRole('button', { name: 'Submit request for review' });
    await submit.focus();
    await expect(submit).toBeFocused();
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().endsWith('/privacy-requests') && r.request().method() === 'POST',
      ),
      page.keyboard.press('Enter'),
    ]);
    expect(response.status()).toBe(201);
    await expect
      .poll(async () =>
        db
          .collection('privacy_requests')
          .countDocuments({ userId: f.actors.caregiver.userId, type: 'ACCESS', status: 'PENDING' }),
      )
      .toBe(1);
    await accessible(page, 'privacy intake');
  } finally {
    await mongoose.disconnect();
  }
});
