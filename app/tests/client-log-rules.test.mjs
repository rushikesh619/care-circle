import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_FRAMES,
  createReportGate,
  errorNameOf,
  frameOf,
  framesOf,
  screenReport,
  shortReference,
  worthReporting,
} from '../src/client-log-rules.mts';

const ORIGIN = 'https://ovi.example';
const REQUEST = '6f9619ff-8b86-4d11-b42d-00c04fc964ff';

test('frameOf: Chrome lines, with and without a function name', () => {
  assert.equal(
    frameOf('    at render (https://ovi.example/assets/index-Bx3k9.js:1:2345)', ORIGIN),
    'at render (/assets/index-Bx3k9.js:1:2345)',
  );
  assert.equal(
    frameOf('    at https://ovi.example/assets/index-Bx3k9.js:10:5', ORIGIN),
    'at /assets/index-Bx3k9.js:10:5',
  );
  assert.equal(
    frameOf('    at async Object.load (https://ovi.example/assets/a.js:2:3)', ORIGIN),
    'at Object.load (/assets/a.js:2:3)',
  );
  assert.equal(
    frameOf('    at new Thing (https://ovi.example/assets/a.js?v=2:2:3)', ORIGIN),
    'at Thing (/assets/a.js:2:3)',
  );
});

test('frameOf: Firefox and Safari lines', () => {
  assert.equal(
    frameOf('render@https://ovi.example/assets/index-Bx3k9.js:1:2345', ORIGIN),
    'at render (/assets/index-Bx3k9.js:1:2345)',
  );
  assert.equal(frameOf('@https://ovi.example/assets/a.js:7:1', ORIGIN), 'at /assets/a.js:7:1');
  // A name the browser decorated is left out; the place is kept.
  assert.equal(
    frameOf('load/promise<@https://ovi.example/assets/a.js:7:1', ORIGIN),
    'at /assets/a.js:7:1',
  );
});

test('frameOf: anything that is not a place in this app is not a frame', () => {
  for (const line of [
    'TypeError: Cannot read properties of undefined (reading "Blood test report")',
    '    at f (https://elsewhere.example/assets/a.js:1:2)',
    '    at f (chrome-extension://abcdef/content.js:1:2)',
    'f@[native code]',
    '    at f (<anonymous>)',
    '    at https://ovi.example.evil.test/assets/a.js:1:2',
    '    at f (https://ovi.example/assets/asha@example.test.js:1:2)',
    '    at f (https://ovi.example/assets/a b.js:1:2)',
    '',
  ])
    assert.equal(frameOf(line, ORIGIN), null, line);
});

test('framesOf: the app’s own frames in order, at most eight, and none for a missing stack', () => {
  const stack = [
    'TypeError: x is undefined',
    '    at a (https://ovi.example/assets/a.js:1:1)',
    '    at b (https://cdn.example/lib.js:1:1)',
    '    at c (https://ovi.example/assets/a.js:3:1)',
  ].join('\n');
  assert.deepEqual(framesOf(stack, ORIGIN), ['at a (/assets/a.js:1:1)', 'at c (/assets/a.js:3:1)']);
  const long = Array.from(
    { length: 30 },
    (_, i) => '    at f (https://ovi.example/assets/a.js:' + (i + 1) + ':1)',
  ).join('\n');
  assert.equal(framesOf(long, ORIGIN).length, MAX_FRAMES);
  assert.deepEqual(framesOf(undefined, ORIGIN), []);
  assert.deepEqual(framesOf(42, ORIGIN), []);
});

test('errorNameOf: the class as a plain word, whatever was thrown', () => {
  assert.equal(errorNameOf(new TypeError('x')), 'TypeError');
  assert.equal(errorNameOf(Object.assign(new Error('x'), { name: 'ApiError' })), 'ApiError');
  assert.equal(errorNameOf(Object.assign(new Error('x'), { name: 'asha@example.test' })), 'Error');
  assert.equal(errorNameOf(Object.assign(new Error('x'), { name: '' })), 'Error');
  assert.equal(errorNameOf('a string'), 'NonError');
  assert.equal(errorNameOf(null), 'NonError');
});

test('screenReport: class, frames, view and request id; never the message', () => {
  const error = Object.assign(
    new TypeError('Cannot read "Blood test report" of asha@example.test'),
    {
      stack:
        'TypeError: Cannot read "Blood test report"\n    at open (https://ovi.example/assets/a.js:4:2)',
      requestId: REQUEST,
    },
  );
  const report = screenReport('unhandledrejection', error, ORIGIN, 'Care overview');
  assert.deepEqual(report, {
    level: 'error',
    kind: 'unhandledrejection',
    errorName: 'TypeError',
    frames: ['at open (/assets/a.js:4:2)'],
    view: 'care_overview',
    requestId: REQUEST,
  });
  const text = JSON.stringify(report);
  assert.equal(text.includes('Blood test'), false);
  assert.equal(text.includes('example.test'), false);
});

test('screenReport: leaves out what it does not have', () => {
  assert.deepEqual(screenReport('error', 'thrown text', ORIGIN), {
    level: 'error',
    kind: 'error',
    errorName: 'NonError',
  });
  const odd = Object.assign(new Error('x'), { stack: undefined, requestId: 'not-an-id' });
  assert.deepEqual(screenReport('render', odd, ORIGIN, '  !!  '), {
    level: 'error',
    kind: 'render',
    errorName: 'Error',
  });
  assert.equal(screenReport('render', new Error('x'), ORIGIN, 'Vault').view, 'vault');
  assert.equal(Object.hasOwn(screenReport('render', null, ORIGIN, 'x'.repeat(41)), 'view'), false);
});

test('worthReporting: ordinary connection trouble and refusals are not problems of the screen', () => {
  const named = (name, extra = {}) => Object.assign(new Error('x'), { name, ...extra });
  assert.equal(worthReporting(named('ConnectionError')), false);
  assert.equal(worthReporting(named('AbortError')), false);
  assert.equal(worthReporting(named('TimeoutError')), false);
  assert.equal(worthReporting(named('Error', { status: 401 })), false);
  assert.equal(worthReporting(named('Error', { status: 409 })), false);
  assert.equal(worthReporting(named('Error', { status: 503 })), true);
  assert.equal(worthReporting(new TypeError('x')), true);
  assert.equal(worthReporting('thrown text'), true);
  assert.equal(worthReporting(null), true);
});

test('createReportGate: the same problem once a minute, and a few a minute in all', () => {
  let now = 0;
  const gate = createReportGate(3, 60000, () => now);
  const report = (n) => ({ level: 'error', kind: 'error', errorName: 'E' + n });
  assert.equal(gate(report(1)), true);
  assert.equal(gate(report(1)), false);
  assert.equal(gate(report(2)), true);
  assert.equal(gate(report(3)), true);
  // The allowance for this minute is used up.
  assert.equal(gate(report(4)), false);
  now = 60000;
  assert.equal(gate(report(1)), true);
  assert.equal(gate(report(4)), true);
  // The same class thrown from another place is another problem.
  const at = (frame) => ({ ...report(9), frames: [frame] });
  assert.equal(gate(at('at a (/assets/a.js:1:1)')), true);
  assert.equal(gate(at('at a (/assets/a.js:1:1)')), false);
});

test('shortReference: eight characters of a request id, nothing for anything else', () => {
  assert.equal(shortReference(REQUEST), '6F9619FF');
  assert.equal(shortReference('synthetic-qa'), '');
  assert.equal(shortReference(''), '');
  assert.equal(shortReference(undefined), '');
  assert.equal(shortReference(42), '');
});
