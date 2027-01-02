import assert from 'node:assert/strict';
import test from 'node:test';
import { failureBlocks } from '../qa/failure-blocks.mjs';

test('a passing log has no failure section', () => {
  assert.equal(failureBlocks('ok 1 - fine\n# pass 1\n  5 passed (1.1m)\n'), '');
});

test('TAP failures are shown through their closing line', () => {
  const log = [
    'ok 1 - first',
    'not ok 2 - QA-DB-01 indexes',
    '  ---',
    "  error: 'Expected values to be strictly deep-equal'",
    '  ...',
    'ok 3 - third',
  ].join('\n');
  assert.equal(
    failureBlocks(log),
    "--- failures ---\nnot ok 2 - QA-DB-01 indexes\n  ---\n  error: 'Expected values to be strictly deep-equal'\n  ...\n--- output tail ---\n",
  );
});

test('Playwright failures are shown with their error and without the attachment list', () => {
  const log = [
    'Running 8 tests using 1 worker',
    '  1) [live-desktop] › tooling/live-e2e/a.spec.mjs:44:1 › QA-UI-05 first case ─────',
    '',
    '    Error: expect(locator).toBeVisible() failed',
    "    Locator: getByRole('heading')",
    '',
    '    attachment #1: screenshot (image/png) ─────',
    '    qa-results/x/test-failed-1.png',
    '    Error Context: qa-results/x/error-context.md',
    '',
    '  2) [live-desktop] › tooling/live-e2e/b.spec.mjs:19:1 › QA-VIS-01 second case ─────',
    '',
    '    Error: screenshots differ',
    '',
    '    Error Context: qa-results/y/error-context.md',
    '',
    '  2 failed',
    '    [live-desktop] › tooling/live-e2e/a.spec.mjs:44:1 › QA-UI-05 first case',
    '  6 passed (1.1m)',
  ].join('\n');
  const shown = failureBlocks(log);
  assert.match(shown, /1\) \[live-desktop\] .* QA-UI-05 first case/);
  assert.match(shown, /Error: expect\(locator\)\.toBeVisible\(\) failed/);
  assert.match(shown, /2\) \[live-desktop\] .* QA-VIS-01 second case/);
  assert.match(shown, /Error: screenshots differ/);
  assert.doesNotMatch(shown, /attachment #1|test-failed-1\.png|Error Context/);
  // The summary list at the end is not a failure block.
  assert.equal(shown.match(/QA-UI-05 first case/g).length, 1);
});

test('a long failure is cut at 45 lines and the whole section at 12,000 characters', () => {
  const long = ['  1) [live-mobile] › a.spec.mjs:1:1 › long case', ...Array(100).fill('    line')];
  const shown = failureBlocks(long.join('\n'));
  assert.equal(shown.split('\n').filter((l) => l === '    line').length, 44);
  const many = Array.from(
    { length: 400 },
    (_, i) => 'not ok ' + i + ' - ' + 'x'.repeat(80) + '\n  ...',
  );
  assert.ok(failureBlocks(many.join('\n')).length < 12100);
});
