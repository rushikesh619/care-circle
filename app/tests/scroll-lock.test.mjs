import assert from 'node:assert/strict';
import test from 'node:test';
import { lockScroll } from '../src/ui/scroll-lock.mts';

/** A stand-in for the page's root element. */
function page(clientWidth) {
  const names = new Set();
  return {
    clientWidth,
    names,
    classList: {
      add: (...n) => n.forEach((x) => names.add(x)),
      remove: (...n) => n.forEach((x) => names.delete(x)),
    },
  };
}

test('the page stops scrolling while a dialog is open and scrolls again when it closes', () => {
  const root = page(390);
  const release = lockScroll(root, 390);
  assert.deepEqual([...root.names], ['scroll-locked']);
  release();
  assert.deepEqual([...root.names], []);
});

test('a scrollbar that takes up room keeps its room, so the page does not jump sideways', () => {
  const root = page(1265);
  const release = lockScroll(root, 1280);
  assert.deepEqual([...root.names].sort(), ['scroll-locked', 'scroll-locked-gutter']);
  release();
  assert.deepEqual([...root.names], []);
});

test('with a dialog on top of another the page stays locked until the last one closes', () => {
  const root = page(1265);
  const first = lockScroll(root, 1280);
  // The second dialog opens with the scrollbar already gone; the kept room must stay.
  root.clientWidth = 1280;
  const second = lockScroll(root, 1280);
  first();
  assert.deepEqual([...root.names].sort(), ['scroll-locked', 'scroll-locked-gutter']);
  // Letting go twice does not unlock on behalf of the dialog that is still open.
  first();
  assert.deepEqual([...root.names].sort(), ['scroll-locked', 'scroll-locked-gutter']);
  second();
  assert.deepEqual([...root.names], []);
});

test('each page keeps its own count', () => {
  const one = page(390),
    other = page(390);
  const release = lockScroll(one, 390);
  lockScroll(other, 390)();
  assert.deepEqual([...one.names], ['scroll-locked']);
  assert.deepEqual([...other.names], []);
  release();
});
