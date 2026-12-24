import test from 'node:test';
import assert from 'node:assert/strict';
import { previewDimensions, previewMime } from '../src/preview-rules.mts';

const png = () =>
  Uint8Array.from(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOs7lnAwMDAwMDAxAADAB3VAau5NBHJAAAAAElFTkSuQmCC',
      'base64',
    ),
  ).buffer;
const jpeg = () =>
  Uint8Array.from([
    255, 216, 255, 192, 0, 11, 8, 0, 2, 0, 3, 1, 1, 17, 0, 255, 218, 0, 8, 1, 1, 0, 0, 63, 0, 255,
    217,
  ]).buffer;

test('preview preflight reads PNG and baseline JPEG dimensions', () => {
  assert.deepEqual(previewDimensions(png(), 'image/png'), { width: 3, height: 2 });
  assert.deepEqual(previewDimensions(jpeg(), 'image/jpeg'), { width: 3, height: 2 });
});

test('preview accepts a 24-megapixel camera photo and rejects one past the pixel cap', () => {
  const photo = jpeg();
  new DataView(photo).setUint16(7, 4000);
  new DataView(photo).setUint16(9, 6000);
  assert.deepEqual(previewDimensions(photo, 'image/jpeg'), { width: 6000, height: 4000 });
  new DataView(photo).setUint16(7, 9000);
  new DataView(photo).setUint16(9, 9000);
  assert.throws(() => previewDimensions(photo, 'image/jpeg'));
});

test('preview rejects unsupported MIME and incorrect signatures', () => {
  assert.equal(previewMime('application/pdf'), false);
  assert.equal(previewMime('image/webp'), false);
  assert.throws(() => previewDimensions(png(), 'application/pdf'));
  assert.throws(() => previewDimensions(png(), 'image/jpeg'));
});

test('preview rejects excessive dimensions, truncation and trailing PNG bytes', () => {
  const large = png();
  new DataView(large).setUint32(16, 100000);
  assert.throws(() => previewDimensions(large, 'image/png'));
  assert.throws(() => previewDimensions(png().slice(0, -1), 'image/png'));
  const trailing = new Uint8Array(png().byteLength + 1);
  trailing.set(new Uint8Array(png()));
  assert.throws(() => previewDimensions(trailing.buffer, 'image/png'));
  const invalid = jpeg();
  new DataView(invalid).setUint16(5, 65535);
  assert.throws(() => previewDimensions(invalid, 'image/jpeg'));
});
