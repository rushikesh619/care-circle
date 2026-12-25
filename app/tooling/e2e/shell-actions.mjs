// Steps through the workspace header that several browser tests share.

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
