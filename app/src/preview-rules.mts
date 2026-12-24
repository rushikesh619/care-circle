// A bounded preflight for browser raster decoding, not a full image or malware parser.
export const maxPreviewBytes = 15 * 1024 * 1024;
// Phone and camera photos are commonly 12–50 MP (a 6000×4000 photo is 24 MP); the preview is
// drawn scaled down to at most 1600 px, so only the decode needs this much memory, briefly.
export const maxPreviewPixels = 50000000;
export const maxPreviewSide = 12000;
export const previewMime = (mime: string) => mime === 'image/png' || mime === 'image/jpeg';

function invalid(): never {
  throw new Error('Preview unavailable: unsupported, malformed or oversized image.');
}
export function previewDimensions(buffer: ArrayBuffer, mime: string) {
  if (!previewMime(mime) || buffer.byteLength < 12 || buffer.byteLength > maxPreviewBytes)
    return invalid();
  const b = new Uint8Array(buffer),
    v = new DataView(buffer);
  let width = 0,
    height = 0;
  if (mime === 'image/png') {
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    if (
      b.length < 45 ||
      !signature.every((byte, i) => b[i] === byte) ||
      v.getUint32(8) !== 13 ||
      v.getUint32(12) !== 0x49484452
    )
      return invalid();
    width = v.getUint32(16);
    height = v.getUint32(20);
    let offset = 8,
      end = false,
      data = false;
    while (offset + 12 <= b.length) {
      const length = v.getUint32(offset),
        kind = v.getUint32(offset + 4),
        next = offset + 12 + length;
      if (next > b.length) return invalid();
      // Reject animated PNG and duplicate IHDR chunks.
      if (
        kind === 0x6163544c ||
        kind === 0x6663544c ||
        kind === 0x66644154 ||
        (kind === 0x49484452 && offset !== 8)
      )
        return invalid();
      if (kind === 0x49444154) data = true;
      if (kind === 0x49454e44) {
        end = length === 0 && next === b.length;
        break;
      }
      offset = next;
    }
    if (!end || !data) return invalid();
  } else {
    if (b[0] !== 255 || b[1] !== 216 || b.at(-2) !== 255 || b.at(-1) !== 217) return invalid();
    let offset = 2,
      scan = false;
    while (offset < b.length) {
      if (b[offset++] !== 255) return invalid();
      while (b[offset] === 255) offset++;
      const marker = b[offset++];
      if (marker === 0 || marker === 216 || marker === 217 || offset + 2 > b.length)
        return invalid();
      const length = v.getUint16(offset);
      if (length < 2 || offset + length > b.length) return invalid();
      if (marker === 192 || marker === 194) {
        if (width || height || length < 8 || b[offset + 2] !== 8) return invalid();
        height = v.getUint16(offset + 3);
        width = v.getUint16(offset + 5);
      } else if (marker >= 192 && marker <= 207 && ![196, 200, 204].includes(marker)) {
        // Only baseline and progressive 8-bit JPEG are supported.
        return invalid();
      }
      if (marker === 218) {
        scan = true;
        break;
      }
      offset += length;
    }
    if (!scan) return invalid();
  }
  if (
    !width ||
    !height ||
    width > maxPreviewSide ||
    height > maxPreviewSide ||
    width * height > maxPreviewPixels
  )
    return invalid();
  return { width, height };
}
