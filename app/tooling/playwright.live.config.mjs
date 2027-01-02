import { defineConfig, devices } from '@playwright/test';
import { join } from 'node:path';
const report = process.env.QA_REPORT_DIR;
const project = process.env.QA_LIVE_PROJECT;
if (project !== undefined && !['desktop', 'mobile'].includes(project))
  throw new Error('Unknown live browser project');
const reportName = project ? 'live-browser-' + project : 'live-browser';

const url = process.env.QA_BASE_URL;
if (
  process.env.CARE_CIRCLE_STAGE !== 'synthetic-qa' ||
  !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(url ?? '')
)
  throw new Error('Live browser QA must use the isolated qa:full environment.');

export default defineConfig({
  testDir: './live-e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  updateSnapshots: 'none',
  reporter: [
    ['list'],
    [
      'html',
      {
        outputFolder: report ? join(report, reportName + '-report') : 'playwright-report/live',
        open: 'never',
      },
    ],
    [
      'junit',
      {
        outputFile: report
          ? join(report, reportName + '-junit.xml')
          : 'test-results/live-junit.xml',
      },
    ],
  ],
  outputDir: report ? join(report, reportName + '-artifacts') : 'test-results/live',
  use: {
    baseURL: url,
    serviceWorkers: 'block',
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'live-desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'live-mobile', use: { ...devices['Pixel 7'] } },
  ],
});
