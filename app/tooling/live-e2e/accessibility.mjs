// Accessibility check shared by the live browser journeys.
import { expect } from '@playwright/test';
import axe from 'axe-core';

/** Runs axe (WCAG 2.0, 2.1 and 2.2, levels A and AA) on the finished screen. */
export async function accessible(page, label) {
  // Measured on the finished screen: partway through an opening animation a menu or dialog is
  // semi-transparent and its text fails the contrast check. Endless animations (the loading
  // ring) are not waited for.
  await page.evaluate(() =>
    Promise.all(
      globalThis.document
        .getAnimations()
        .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime))
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );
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
