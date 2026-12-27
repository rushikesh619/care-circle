// Steps through the workspace header and menu that several browser tests share.
import { expect } from '@playwright/test';

/**
 * Opens a page from the workspace menu. On a phone the menu is a bar at the bottom of the
 * screen and Timeline and Team are behind "More" (UI/UX step 20); on a wide screen every page
 * is in the sidebar.
 */
export async function goTo(page, name) {
  const menu = page.getByRole('navigation', { name: 'Care workspace' });
  await menu.waitFor();
  const direct = menu.getByRole('button', { name, exact: true });
  if (await direct.isVisible()) return direct.click();
  await menu.getByRole('button', { name: 'More', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'More' })
    .getByRole('button', { name, exact: true })
    .click();
}

/**
 * Reloads the page the way the browser's reload button does. Use it where a test looks at the
 * address or the browser's history afterwards. Found with a diagnostic run in three engines
 * (27 December 2026):
 * - Firefox under Playwright: `page.reload()` on an address with a "#" part is a new navigation,
 *   not a reload. It adds a history entry and loses the entry's state. `location.reload()` is a
 *   true reload, like the button.
 * - WebKit under Playwright: any reload after the history was moved back or forward hangs or
 *   crashes the page, also on a page with no app code. So a test reloads before it uses Back
 *   or Forward, never after.
 */
export async function reload(page) {
  await Promise.all([
    page.waitForEvent('load'),
    page.evaluate(() => globalThis.location.reload()).catch(() => {}),
  ]);
}

/**
 * Shows a list's filters. On a phone they open in a sheet over the page; on a wide screen they
 * are on the page already, or folded under the same "Filters" button (doses).
 */
export async function openFilters(page) {
  const toggle = page.getByRole('button', { name: /^Filters/ });
  if (!(await toggle.isVisible())) return;
  if (await page.getByRole('button', { name: 'Show results' }).isVisible()) return;
  if ((await toggle.getAttribute('aria-expanded')) === 'true') return;
  await toggle.click();
}

/**
 * Puts the filters away again. On a phone the sheet covers the page, so a test closes it before
 * it uses the list behind; the choices made in it stay.
 */
export async function closeFilters(page) {
  const done = page.getByRole('button', { name: 'Show results' });
  if (await done.isVisible()) {
    await done.click();
    await expect(done).toHaveCount(0);
    return;
  }
  const toggle = page.getByRole('button', { name: /^Filters/ });
  if ((await toggle.isVisible()) && (await toggle.getAttribute('aria-expanded')) === 'true')
    await toggle.click();
}

/** Opens Settings from the account menu, then one of its sections when `section` is given. */
export async function openSettings(page, section) {
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  if (section) await openSection(page, section);
}

/** Moves to another section of the Settings page that is already open. */
export async function openSection(page, section) {
  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('button', { name: section, exact: true })
    .click();
}

/** Opens the Notifications page: the header bell, then "See all notifications". */
export async function openNotifications(page) {
  await page.getByRole('button', { name: 'Recent notifications' }).click();
  await page
    .getByRole('dialog', { name: 'Recent notifications' })
    .getByRole('button', { name: 'See all notifications' })
    .click();
}

/** Chooses "Sign out" in the account menu. */
export async function signOut(page) {
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
}

/** Presses "Generate new codes" and agrees to replace the earlier set. */
export async function replaceRecoveryCodes(page, scope = page) {
  await scope.getByRole('button', { name: 'Generate new codes' }).click();
  await page
    .getByRole('dialog', { name: 'Generate new recovery codes?' })
    .getByRole('button', { name: 'Replace my codes' })
    .click();
}

/**
 * Records the dose on screen as 'Taken' or 'Skipped': the button on its card, then the
 * confirmation in the dialog that opens. A skipped dose needs `reason`.
 */
export async function recordDose(page, choice, { reason } = {}) {
  await page.getByRole('button', { name: choice, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Record dose as ' + choice.toLowerCase() });
  if (reason) await dialog.getByLabel('Reason for skipping').fill(reason);
  await dialog.getByRole('button', { name: 'Confirm ' + choice.toLowerCase() }).click();
  return dialog;
}
