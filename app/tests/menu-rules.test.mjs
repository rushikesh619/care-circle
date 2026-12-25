import assert from 'node:assert/strict';
import test from 'node:test';
import { isMenuKey, nextMenuIndex, openingIndex } from '../src/ui/menu-rules.mts';

test('menu keys: only the four movement keys count', () => {
  for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End']) assert.equal(isMenuKey(key), true);
  for (const key of ['Enter', ' ', 'Escape', 'Tab', 'a', 'ArrowLeft'])
    assert.equal(isMenuKey(key), false);
});

test('arrows move one item and wrap around', () => {
  const all = [true, true, true];
  assert.equal(nextMenuIndex('ArrowDown', 0, all), 1);
  assert.equal(nextMenuIndex('ArrowDown', 2, all), 0);
  assert.equal(nextMenuIndex('ArrowUp', 0, all), 2);
  assert.equal(nextMenuIndex('ArrowUp', 2, all), 1);
});

test('with nothing highlighted, Down starts at the top and Up at the bottom', () => {
  const all = [true, true, true];
  assert.equal(nextMenuIndex('ArrowDown', -1, all), 0);
  assert.equal(nextMenuIndex('ArrowUp', -1, all), 2);
  // An index left over from a longer list is treated the same way.
  assert.equal(nextMenuIndex('ArrowDown', 7, all), 0);
});

test('disabled items are skipped by every key', () => {
  const some = [false, true, false, true, false];
  assert.equal(nextMenuIndex('ArrowDown', 1, some), 3);
  assert.equal(nextMenuIndex('ArrowDown', 3, some), 1);
  assert.equal(nextMenuIndex('ArrowUp', 1, some), 3);
  assert.equal(nextMenuIndex('Home', 3, some), 1);
  assert.equal(nextMenuIndex('End', 1, some), 3);
});

test('a menu with one choice stays on it; a menu with none highlights nothing', () => {
  assert.equal(nextMenuIndex('ArrowDown', 1, [false, true]), 1);
  assert.equal(nextMenuIndex('ArrowUp', 1, [false, true]), 1);
  for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End']) {
    assert.equal(nextMenuIndex(key, 0, [false, false]), -1);
    assert.equal(nextMenuIndex(key, -1, []), -1);
  }
});

test('an opening menu highlights the checked item, else the first or last enabled one', () => {
  assert.equal(openingIndex([{}, { checked: true }, {}]), 1);
  assert.equal(openingIndex([{}, { checked: true, disabled: true }, {}]), 0);
  assert.equal(openingIndex([{ disabled: true }, {}, {}]), 1);
  assert.equal(openingIndex([{}, {}, { disabled: true }], 'last'), 1);
  assert.equal(openingIndex([{ disabled: true }]), -1);
  assert.equal(openingIndex([]), -1);
});
