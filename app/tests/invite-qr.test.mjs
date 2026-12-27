import assert from 'node:assert/strict';
import test from 'node:test';
import jsQR from 'jsqr';
import { QR_IMAGE_NAME, inviteQr, qrImageLayout, qrImageText } from '../src/invite-qr.mts';
import { qrMatrix } from '../src/qr-matrix.mjs';

// A made-up code of the right length and characters, not a real invitation.
const code = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde';
const origin = 'https://care-circle-pilot.onrender.com';

/** Reads a QR matrix back the way a phone camera would. */
function decode(qr, scale = 6) {
  const side = qr.size * scale;
  const data = new Uint8ClampedArray(side * side * 4).fill(255);
  for (const [col, row] of qr.cells)
    for (let dy = 0; dy < scale; dy++)
      for (let dx = 0; dx < scale; dx++) {
        const i = ((row * scale + dy) * side + col * scale + dx) * 4;
        data[i] = data[i + 1] = data[i + 2] = 0;
      }
  return jsQR(data, side, side, { inversionAttempts: 'dontInvert' })?.data;
}

test('inviteQr encodes exactly the app’s invitation link, which a camera reads back', () => {
  assert.equal(code.length, 43);
  const qr = inviteQr(origin, code);
  assert.equal(decode(qr), origin + '/#invite=' + code);
  // The path and the list of cells describe the same modules.
  assert.equal([...qr.path.matchAll(/M\d+ \d+h1v1h-1z/g)].length, qr.cells.length);
  // A trailing slash on the origin makes no difference.
  assert.equal(decode(inviteQr(origin + '/', code)), origin + '/#invite=' + code);
  // Development on this computer works over http.
  assert.equal(
    decode(inviteQr('http://127.0.0.1:5173', code)),
    'http://127.0.0.1:5173/#invite=' + code,
  );
});

test('inviteQr refuses anything that is not an invitation link of this app', () => {
  for (const bad of ['', 'short', code + 'x', code.slice(0, 42) + '!', code.slice(0, 42) + '/'])
    assert.throws(() => inviteQr(origin, bad), /Invalid invitation link/, bad);
  for (const site of [
    'http://care-circle-pilot.onrender.com',
    'javascript:alert(1)',
    'https://care-circle-pilot.onrender.com/other',
    'https://care-circle-pilot.onrender.com?x=1',
    'ftp://example.test',
  ])
    assert.throws(() => inviteQr(site, code), site);
  assert.throws(() => inviteQr('not a url', code));
});

test('the authenticator QR code still comes from the same encoder', () => {
  const text = 'otpauth://totp/Ovi:a?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  const shared = qrMatrix(text);
  assert.equal(decode(shared), text);
  assert.ok(shared.size >= 21 + 8);
});

test('the saved picture is big enough to scan and names nobody', () => {
  const qr = inviteQr(origin, code);
  const layout = qrImageLayout(qr.size);
  assert.ok(layout.scale >= 8);
  assert.ok(layout.codeSide >= 400);
  assert.equal(layout.codeSide, qr.size * layout.scale);
  assert.equal(layout.width, layout.codeSide);
  assert.ok(layout.titleY > layout.codeSide && layout.noteY > layout.titleY);
  assert.ok(layout.height > layout.noteY);
  // A small code is scaled up to 400 pixels; a large one keeps 8 pixels per module.
  assert.equal(qrImageLayout(29).scale, 14);
  assert.equal(qrImageLayout(80).scale, 8);
  assert.deepEqual(qrImageText('Ovi'), {
    title: 'Scan to join the care circle on Ovi',
    note: 'Each request is approved by the care circle’s administrator.',
  });
  assert.equal(QR_IMAGE_NAME, 'care-circle-invitation.png');
  assert.equal(QR_IMAGE_NAME.includes(code), false);
});
