import { qrMatrix } from './qr-matrix.mjs';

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
  const { size, path } = qrMatrix(uri);
  return { size, path };
}
