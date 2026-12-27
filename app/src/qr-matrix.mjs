import QRCode from 'qrcode';

/**
 * A QR code for `text`, drawn on the device: no request is made. The result is the side length
 * in modules (quiet zone included), an SVG path of the dark modules, and the same modules as a
 * list of [column, row] for drawing on a canvas.
 */
export function qrMatrix(text) {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const quietZone = 4;
  const size = qr.modules.size + 2 * quietZone;
  const cells = [];
  let path = '';
  for (let row = 0; row < qr.modules.size; row++) {
    for (let col = 0; col < qr.modules.size; col++) {
      if (qr.modules.get(row, col)) {
        const x = col + quietZone,
          y = row + quietZone;
        cells.push([x, y]);
        path += 'M' + x + ' ' + y + 'h1v1h-1z';
      }
    }
  }
  return { size, path, cells };
}
