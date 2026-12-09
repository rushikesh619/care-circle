import { expect, test } from '@playwright/test';

function error(route, status, code) {
  return route.fulfill({
    status,
    json: { error: { code, message: code, details: {}, requestId: 'synthetic-qa' } },
  });
}

test.beforeEach(async ({ page }) => {
  // Fail closed: all API calls are intercepted. Never use the live Atlas-backed API.
  await page.route('**/api/v2/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v2/auth/refresh') return error(route, 401, 'SESSION_REVOKED');
    return error(route, 503, 'DEPENDENCY_UNAVAILABLE');
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
});

test('signed-out layout does not mount the care workspace', async ({ page }) => {
  await expect(page.getByLabel('Test email')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Care workspace' })).toHaveCount(0);
  await expect(page.getByText('Synthetic staging • No real patient data')).toBeVisible();
  const overflow = await page.evaluate(
    () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth + 1,
  );
  expect(overflow).toBe(false);
});

test('registration and verification tabs expose their expected fields', async ({ page }) => {
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await expect(page.getByLabel('Fictional display name')).toBeVisible();
  await page.getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Verify test account' })).toBeVisible();
  await expect(page.getByLabel('Verification code')).toBeVisible();
  await expect(page.getByLabel('Password')).toHaveCount(0);
});

test('MFA challenge is shown only after login requests it', async ({ page }) => {
  await page.route('**/api/v2/auth/login', (route) => error(route, 401, 'MFA_REQUIRED'));
  await expect(page.getByLabel('Authenticator code')).toHaveCount(0);
  await page.getByLabel('Test email').fill('qa@example.test');
  await page.getByLabel('Password').fill('fictional-qa-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByLabel('Authenticator code')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm and sign in' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Care workspace' })).toHaveCount(0);
});

test('fixture entry can return to sign in without opening workspace', async ({ page }) => {
  await page.getByRole('button', { name: 'Use existing test fixture token' }).click();
  await expect(page.getByRole('heading', { name: 'Open fixture session' })).toBeVisible();
  await expect(page.getByLabel('Fixture token')).toBeVisible();
  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
});
