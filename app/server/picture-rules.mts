// Profile pictures: what the server accepts and who may see one. A picture is a small square
// JPEG that the browser has already cropped and shrunk; the server checks its structure, removes
// everything that is not needed to draw it (camera details, location, comments) and stores the
// rest. Pure rules, no database.

/** Shortest and longest side, in pixels, of a picture the server keeps. */
export const PICTURE_MIN_SIDE = 64;
export const PICTURE_MAX_SIDE = 512;
/** Largest stored picture, in bytes. */
export const PICTURE_MAX_BYTES = 60_000;
/** Longest base64 text of a picture in a request: PICTURE_MAX_BYTES and room for metadata. */
export const PICTURE_MAX_BASE64 = 100_000;

export type PictureProblem =
  | 'NOT_BASE64'
  | 'TOO_LARGE'
  | 'NOT_JPEG'
  | 'UNSUPPORTED_JPEG'
  | 'NOT_SQUARE'
  | 'WRONG_SIZE';
export type CheckedPicture =
  | { ok: true; data: Buffer; side: number }
  | { ok: false; problem: PictureProblem };

const SOI = 0xd8,
  EOI = 0xd9,
  SOS = 0xda,
  APP0 = 0xe0,
  COM = 0xfe;
// Baseline, extended and progressive Huffman frames; their tables; restart interval.
const FRAMES = new Set([0xc0, 0xc1, 0xc2]),
  TABLES = new Set([0xdb, 0xc4, 0xdd]);
const isApp = (marker: number) => marker >= APP0 && marker <= 0xef;
const refuse = (problem: PictureProblem): CheckedPicture => ({ ok: false, problem });

/** Canonical base64 only: no line breaks, no URL alphabet, padding where it belongs. */
export function decodeBase64(text: string): Buffer | null {
  if (text.length === 0 || text.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text))
    return null;
  const data = Buffer.from(text, 'base64');
  return data.toString('base64') === text ? data : null;
}

/**
 * Checks a JPEG and returns it without its metadata. Kept, in their order: the JFIF header,
 * the quantisation and Huffman tables, the restart interval, the frame, and everything from the
 * first scan to the end. Dropped: every other application segment (Exif with the camera and the
 * place, colour profiles, thumbnails) and comments. Anything else is refused, not guessed at.
 */
export function cleanJpeg(bytes: Buffer): CheckedPicture {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== SOI) return refuse('NOT_JPEG');
  if (bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== EOI)
    return refuse('NOT_JPEG');
  const kept: Buffer[] = [bytes.subarray(0, 2)];
  let at = 2,
    side = 0;
  for (;;) {
    if (at + 4 > bytes.length || bytes[at] !== 0xff) return refuse('NOT_JPEG');
    const marker = bytes[at + 1],
      length = bytes.readUInt16BE(at + 2),
      end = at + 2 + length;
    if (length < 2 || end > bytes.length) return refuse('NOT_JPEG');
    if (marker === SOS) {
      if (!side) return refuse('NOT_JPEG');
      kept.push(bytes.subarray(at));
      break;
    }
    if (FRAMES.has(marker)) {
      // Precision, height, width, number of components.
      if (side || length < 8) return refuse('NOT_JPEG');
      const height = bytes.readUInt16BE(at + 5),
        width = bytes.readUInt16BE(at + 7),
        components = bytes[at + 9];
      if (components !== 1 && components !== 3) return refuse('UNSUPPORTED_JPEG');
      if (width !== height) return refuse('NOT_SQUARE');
      if (width < PICTURE_MIN_SIDE || width > PICTURE_MAX_SIDE) return refuse('WRONG_SIZE');
      side = width;
      kept.push(bytes.subarray(at, end));
    } else if (TABLES.has(marker) || marker === APP0) kept.push(bytes.subarray(at, end));
    else if (!isApp(marker) && marker !== COM) return refuse('UNSUPPORTED_JPEG');
    at = end;
  }
  const data = Buffer.concat(kept);
  return data.length > PICTURE_MAX_BYTES ? refuse('TOO_LARGE') : { ok: true, data, side };
}

/** The picture of a request body's base64 text, checked and cleaned. */
export function readPicture(base64: unknown): CheckedPicture {
  if (typeof base64 !== 'string') return refuse('NOT_BASE64');
  if (base64.length > PICTURE_MAX_BASE64) return refuse('TOO_LARGE');
  const bytes = decodeBase64(base64);
  return bytes ? cleanJpeg(bytes) : refuse('NOT_BASE64');
}

export type PictureViewer = {
  viewer: string;
  owner: string;
  /** The viewer's active memberships. */
  memberships: ReadonlyArray<{ groupId: string; role: string }>;
  /** Circles the owner is an active member of. */
  ownerCircles: ReadonlySet<string>;
  /** Circles the owner has asked to join and is still waiting for. */
  ownerRequests: ReadonlySet<string>;
};

/**
 * Who may see a person's picture (owner decision, 31 December 2026): the person, the members
 * of a care circle the person belongs to, and the administrator of a circle the person has
 * asked to join, while the request waits.
 */
export function pictureVisible(x: PictureViewer): boolean {
  if (x.viewer === x.owner) return true;
  return x.memberships.some(
    (m) =>
      x.ownerCircles.has(m.groupId) ||
      (m.role === 'PRIMARY_ADMIN' && x.ownerRequests.has(m.groupId)),
  );
}
