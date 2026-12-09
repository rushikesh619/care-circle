import test from 'node:test';
import assert from 'node:assert/strict';
import jsQR from 'jsqr';
import { enrollmentQr } from '../src/mfa-qr.mjs';

// Public RFC test vector, not a real enrollment secret.
const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const uri =
  'otpauth://totp/CareCircle:qr-test%40example.test?secret=' + secret + '&issuer=CareCircle';

test('MFA SVG matrix decodes to the exact original enrollment URI', () => {
  const qr = enrollmentQr(uri, secret);
  const scale = 6,
    size = qr.size * scale;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  const cells = [...qr.path.matchAll(/M(\d+) (\d+)h1v1h-1z/g)];
  assert.ok(cells.length > 0);
  for (const [, x, y] of cells) {
    const col = Number(x),
      row = Number(y);
    assert.ok(col >= 4 && col < qr.size - 4 && row >= 4 && row < qr.size - 4);
    for (let dy = 0; dy < scale; dy++)
      for (let dx = 0; dx < scale; dx++) {
        const i = ((row * scale + dy) * size + col * scale + dx) * 4;
        data[i] = data[i + 1] = data[i + 2] = 0;
      }
  }
  const result = jsQR(data, size, size, { inversionAttempts: 'dontInvert' });
  assert.equal(result?.data, uri);
});

test('rejects external URLs, wrong enrollment keys and invalid Base32', () => {
  assert.throws(() => enrollmentQr('https://example.test/?secret=' + secret, secret));
  assert.throws(() => enrollmentQr(uri, 'A'.repeat(32)));
  assert.throws(() => enrollmentQr(uri, '1'.repeat(32)));
  assert.throws(() => enrollmentQr(uri + '&secret=' + secret, secret));
});
