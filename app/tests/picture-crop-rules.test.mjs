import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_ZOOM,
  clampCrop,
  frameSide,
  initialOf,
  keyMove,
  moveCrop,
  photoProblem,
  pictureKey,
  saveProblem,
  sourceSquare,
  startCrop,
  toBase64,
  zoomCrop,
} from '../src/picture-rules.mts';

const wide = { width: 320, height: 200 },
  tall = { width: 300, height: 600 };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' is not ' + b);

test('a photo opens with its middle in the frame, as much as fits', () => {
  assert.deepEqual(sourceSquare(wide, startCrop), { left: 60, top: 0, side: 200 });
  assert.deepEqual(sourceSquare(tall, startCrop), { left: 0, top: 150, side: 300 });
  assert.deepEqual(sourceSquare({ width: 64, height: 64 }, startCrop), {
    left: 0,
    top: 0,
    side: 64,
  });
});

test('dragging moves the photo under the frame and stops at its edges', () => {
  // Dragged a quarter of the frame to the right: 50 pixels more of the left are shown.
  const moved = moveCrop(wide, startCrop, 0.25, 0);
  near(sourceSquare(wide, moved).left, 10);
  // Further than the photo reaches: the frame stays inside.
  assert.equal(sourceSquare(wide, moveCrop(wide, startCrop, 5, 0)).left, 0);
  near(sourceSquare(wide, moveCrop(wide, startCrop, -5, 0)).left, 120);
  // A wide photo has nowhere to go up or down until it is zoomed.
  assert.equal(sourceSquare(wide, moveCrop(wide, startCrop, 0, 3)).top, 0);
  const zoomed = zoomCrop(wide, startCrop, 2);
  assert.deepEqual(sourceSquare(wide, zoomed), { left: 110, top: 50, side: 100 });
  assert.equal(sourceSquare(wide, moveCrop(wide, zoomed, 0, 3)).top, 0);
  near(sourceSquare(wide, moveCrop(wide, zoomed, 0, -3)).top, 100);
});

test('zoom stays between 1 and 4 and keeps the frame inside the photo', () => {
  assert.equal(frameSide(wide, 0.2), 200);
  assert.equal(frameSide(wide, 99), 200 / MAX_ZOOM);
  assert.equal(zoomCrop(wide, startCrop, Number.NaN).zoom, 1);
  // Zoomed into the right edge, then zoomed out again: the frame is pulled back in.
  const corner = moveCrop(wide, zoomCrop(wide, startCrop, 4), -9, -9);
  near(sourceSquare(wide, corner).left, 270);
  near(sourceSquare(wide, corner).top, 150);
  const out = zoomCrop(wide, corner, 1);
  near(sourceSquare(wide, out).left, 120);
  assert.equal(sourceSquare(wide, out).top, 0);
  assert.deepEqual(clampCrop(wide, { zoom: 1, x: 7, y: -7 }), { zoom: 1, x: 0.6875, y: 0.5 });
});

test('arrow keys move the view the way the arrow points; other keys do nothing', () => {
  const zoomed = zoomCrop(wide, startCrop, 2),
    left = (crop) => sourceSquare(wide, crop).left,
    top = (crop) => sourceSquare(wide, crop).top;
  near(left(keyMove(wide, zoomed, 'ArrowRight', false)), 112);
  near(left(keyMove(wide, zoomed, 'ArrowLeft', false)), 108);
  near(top(keyMove(wide, zoomed, 'ArrowDown', true)), 60);
  near(top(keyMove(wide, zoomed, 'ArrowUp', true)), 40);
  assert.equal(keyMove(wide, zoomed, 'Enter', false), null);
  assert.equal(keyMove(wide, zoomed, 'a', false), null);
});

test('a file that is not a usable photo is explained', () => {
  assert.equal(photoProblem(wide), '');
  assert.match(photoProblem(null), /could not be opened as a picture/);
  assert.match(photoProblem({ width: 0, height: 0 }), /could not be opened/);
  assert.match(photoProblem({ width: 400, height: 63 }), /too small/);
  assert.match(saveProblem('FILE_TOO_LARGE'), /too large/);
  assert.match(saveProblem('VALIDATION_FAILED'), /could not be saved\. Try another photo/);
  assert.match(saveProblem('DEPENDENCY_UNAVAILABLE'), /Check your connection/);
});

test('initials, cache keys and base64', () => {
  assert.equal(initialOf('  meera joshi'), 'M');
  assert.equal(initialOf(''), '?');
  assert.equal(initialOf(null), '?');
  assert.equal(pictureKey('abc', 3), 'abc:3');
  assert.equal(toBase64(new Uint8Array([0xff, 0xd8, 0xff, 0xd9])), '/9j/2Q==');
  const long = new Uint8Array(70000).fill(65);
  assert.equal(toBase64(long), Buffer.from(long).toString('base64'));
});
