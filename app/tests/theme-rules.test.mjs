import assert from 'node:assert/strict';
import test from 'node:test';
import {
  barColour,
  readChoice,
  resolveTheme,
  THEME_KEY,
  themeChoices,
  themeHint,
} from '../src/theme-rules.mts';

test('the three choices, in the order Settings shows them', () => {
  assert.deepEqual(
    themeChoices.map((c) => [c.value, c.label]),
    [
      ['device', 'Same as device'],
      ['light', 'Light'],
      ['dark', 'Dark'],
    ],
  );
  assert.equal(THEME_KEY, 'ovi.theme.v1');
});

test('a stored value is read back; anything else means "Same as device"', () => {
  assert.equal(readChoice('light'), 'light');
  assert.equal(readChoice('dark'), 'dark');
  assert.equal(readChoice('device'), 'device');
  for (const other of [null, undefined, '', 'DARK', 'sepia', '{"theme":"dark"}'])
    assert.equal(readChoice(other), 'device');
});

test('"Same as device" follows the device; Light and Dark ignore it', () => {
  assert.equal(resolveTheme('device', true), 'dark');
  assert.equal(resolveTheme('device', false), 'light');
  for (const deviceDark of [true, false]) {
    assert.equal(resolveTheme('light', deviceDark), 'light');
    assert.equal(resolveTheme('dark', deviceDark), 'dark');
  }
});

test('the line under the choice says what is in use now', () => {
  assert.equal(themeHint('device', 'dark'), 'Follows this device, which is set to dark now.');
  assert.equal(themeHint('device', 'light'), 'Follows this device, which is set to light now.');
  assert.equal(themeHint('light', 'light'), 'Light colours on this device.');
  assert.equal(themeHint('dark', 'dark'), 'Dark colours on this device.');
});

test('the browser bar takes the brand teal on light and the page colour on dark', () => {
  assert.deepEqual(barColour, { light: '#087b70', dark: '#0f181c' });
});
