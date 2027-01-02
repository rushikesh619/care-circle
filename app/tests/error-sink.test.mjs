import assert from 'node:assert/strict';
import test from 'node:test';
import { addErrorSink, routeError } from '../src/ui/error-sink.mts';

test('with no dialog open the message is not taken', () => {
  assert.equal(routeError('Something failed'), false);
});

test('the dialog opened last gets the message; closing it hands back to the one below', () => {
  const first = [],
    second = [];
  const closeFirst = addErrorSink((m) => first.push(m));
  assert.equal(routeError('one'), true);
  const closeSecond = addErrorSink((m) => second.push(m));
  assert.equal(routeError('two'), true);
  closeSecond();
  assert.equal(routeError('three'), true);
  closeFirst();
  assert.equal(routeError('four'), false);
  assert.deepEqual(first, ['one', 'three']);
  assert.deepEqual(second, ['two']);
});

test('closing out of order removes only that dialog, and closing twice is harmless', () => {
  const lower = [],
    upper = [];
  const closeLower = addErrorSink((m) => lower.push(m));
  const closeUpper = addErrorSink((m) => upper.push(m));
  closeLower();
  closeLower();
  assert.equal(routeError('still open'), true);
  assert.deepEqual(upper, ['still open']);
  assert.deepEqual(lower, []);
  closeUpper();
  assert.equal(routeError('none'), false);
});
