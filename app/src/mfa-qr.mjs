import QRCode from 'qrcode';

// The input is the existing server-issued enrollment URI, never an external URL
// to retrieve. Only a local, synchronous QR encoding operation is performed.
export function enrollmentQr(uri, expectedSecret) {
  const parsed = new URL(uri);
  if (
    parsed.protocol !== 'otpauth:' ||
    parsed.hostname !== 'totp' ||
    !/^[A-Z2-7]{32}$/.test(expectedSecret) ||
    parsed.searchParams.getAll('secret').length !== 1 ||
    parsed.searchParams.get('secret') !== expectedSecret
  ) {
    throw new Error('Invalid authenticator enrollment');
  }
  const qr = QRCode.create(uri, { errorCorrectionLevel: 'M' });
  const quietZone = 4;
  const size = qr.modules.size + 2 * quietZone;
  let path = '';
  for (let row = 0; row < qr.modules.size; row++) {
    for (let col = 0; col < qr.modules.size; col++) {
      if (qr.modules.get(row, col)) {
        path += 'M' + (col + quietZone) + ' ' + (row + quietZone) + 'h1v1h-1z';
      }
    }
  }
  return { size, path };
}
