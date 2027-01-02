import { expect, test } from '@playwright/test';
import mongoose from 'mongoose';
import { fixture, qaDatabase } from '../../qa/fixtures.mjs';
import { onCanvas, pdfFile } from '../e2e/pdf-fixture.mjs';
import { accessible } from './accessibility.mjs';

// The PDF preview against the built app and the real server, so that the viewer, its worker and
// the files it loads by name are exercised under the server's own security headers (content
// security policy and cross-origin isolation). The sign-in, session and care circle are real;
// only the document list and the document's content are supplied here, because the local
// infrastructure has no document storage.

const block = { rgb: [0, 0, 0], box: [100, 650, 200, 80] };
const file = pdfFile([
  { text: 'Synthetic page 1', marks: [block] },
  { text: 'Synthetic page 2', marks: [] },
]);

test('QA-UI-05 PDF preview draws under the real security headers', async ({ page }) => {
  const db = await qaDatabase();
  try {
    const f = await fixture(db);
    const id = new mongoose.Types.ObjectId().toString();
    const document = {
      id,
      groupId: String(f.group),
      version: 1,
      title: 'Synthetic discharge summary',
      category: 'DISCHARGE_SUMMARY',
      documentDate: '2026-12-08',
      mimeType: 'application/pdf',
      sizeBytes: file.length,
      sharedWithCaregivers: true,
      uploadedBy: String(f.actors.admin.userId),
      isArchived: false,
      createdAt: '2026-12-09T06:30:00Z',
    };
    await page.route('**/api/v2/groups/*/documents?*', (route) =>
      route.fulfill({ json: { items: [document], nextCursor: null } }),
    );
    await page.route('**/api/v2/documents/' + id + '/content', (route) =>
      route.fulfill({ contentType: 'application/pdf', body: file }),
    );
    // Anything the browser refuses under the page's security policy is reported on the console.
    // (A worker refused for cross-origin isolation is caught by the worker check below.)
    const refused = [];
    page.on('console', (message) => {
      if (/content security policy|refused to/i.test(message.text())) refused.push(message.text());
    });
    page.on('pageerror', (error) => refused.push(String(error)));

    await page.goto('/');
    await page.getByLabel('Email address').fill(f.actors.caregiver.email);
    await page.getByLabel('Password').fill(f.actors.caregiver.password);
    await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Today', exact: true, level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Vault', exact: true }).click();
    await page
      .getByRole('article', { name: 'Synthetic discharge summary', exact: true })
      .getByRole('button', { name: 'Preview PDF', exact: true })
      .click();

    const dialog = page.getByRole('dialog', { name: 'Synthetic discharge summary' });
    const canvas = dialog.getByRole('img', { name: 'Page 1 of 2 of the selected document' });
    await expect(canvas).toHaveAttribute('aria-busy', 'false');
    await expect(canvas).toHaveAttribute('width', '1600');
    const colour = await canvas.evaluate(
      (el, at) => {
        const data = el
          .getContext('2d')
          .getImageData(Math.floor(el.width * at[0]), Math.floor(el.height * at[1]), 1, 1).data;
        return [data[0], data[1], data[2]];
      },
      onCanvas(200, 690),
    );
    expect(colour.every((channel) => channel < 60)).toBe(true);
    // The file is read in the viewer's own worker thread, started from this origin.
    expect(page.workers().map((worker) => new URL(worker.url()).pathname)).toEqual([
      expect.stringMatching(/^\/assets\/pdf\.worker\.min-[\w-]+\.mjs$/),
    ]);
    await accessible(page, 'PDF preview dialog');

    await dialog.getByRole('button', { name: 'Next page' }).click();
    await expect(
      dialog.getByRole('img', { name: 'Page 2 of 2 of the selected document' }),
    ).toHaveAttribute('aria-busy', 'false');
    expect(refused).toEqual([]);
    // The viewer came from this origin: its worker and nothing from anywhere else.
    const loaded = await page.evaluate(() =>
      globalThis.performance
        .getEntriesByType('resource')
        .map((entry) => new URL(entry.name))
        .filter((url) => /pdf/i.test(url.pathname))
        .map((url) => url.origin === globalThis.location.origin),
    );
    expect(loaded.length).toBeGreaterThan(0);
    expect(loaded.every(Boolean)).toBe(true);
  } finally {
    await mongoose.disconnect();
  }
});
