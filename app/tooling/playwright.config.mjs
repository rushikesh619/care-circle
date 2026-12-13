import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const report = process.env.QA_REPORT_DIR;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: report
    ? [
        ['list'],
        ['html', { open: 'never', outputFolder: join(report, 'browser-report') }],
        ['junit', { outputFile: join(report, 'mocked-browser-junit.xml') }],
      ]
    : [['list'], ['html', { open: 'never' }]],
  outputDir: report ? join(report, 'mocked-browser-artifacts') : 'test-results',
  use: {
    baseURL: 'http://127.0.0.1:5174',
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'] } },
    ...(process.env.QA_CROSS_BROWSER === 'true'
      ? [
          { name: 'desktop-firefox', use: { ...devices['Desktop Firefox'] } },
          { name: 'desktop-webkit', use: { ...devices['Desktop Safari'] } },
        ]
      : []),
  ],
  webServer: {
    command: 'npm run dev -- --mode qa --port 5174 --strictPort',
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    url: 'http://127.0.0.1:5174',
    reuseExistingServer: false,
    timeout: 30000,
  },
});
