// Profile pictures on the device: how a chosen photo is fitted into the round frame, and what
// is sent. The browser cuts a square out of the photo, shrinks it and sends a small JPEG; the
// original photo never leaves the device. Pure rules, no DOM.

/** Side of the picture that is sent, in pixels. */
export const PICTURE_SIDE = 256;
/** Largest picture the server keeps, in bytes (server/picture-rules.mts). */
export const PICTURE_MAX_BYTES = 60_000;
/** Smallest photo that can be used: its shorter side, in pixels. */
export const PHOTO_MIN_SIDE = 64;
/** JPEG qualities tried in turn until the picture is small enough. */
export const PICTURE_QUALITIES = [0.86, 0.76, 0.64, 0.5] as const;
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;
/** One press of an arrow key moves the photo by this share of the frame; with Shift, more. */
export const KEY_STEP = 0.02;
export const KEY_STEP_LARGE = 0.1;

export type PhotoSize = { width: number; height: number };
/**
 * Where the frame sits on the photo: `zoom` 1 shows as much as fits, and `x`, `y` are the
 * frame's centre as a share of the photo's width and height (0.5, 0.5 is the middle).
 */
export type Crop = { zoom: number; x: number; y: number };
export const startCrop: Crop = { zoom: MIN_ZOOM, x: 0.5, y: 0.5 };

const between = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, Number.isFinite(value) ? value : low));

/** Side, in the photo's pixels, of the square the frame shows. */
export const frameSide = (photo: PhotoSize, zoom: number) =>
  Math.min(photo.width, photo.height) / between(zoom, MIN_ZOOM, MAX_ZOOM);

/** The same crop with its zoom in range and the frame wholly inside the photo. */
export function clampCrop(photo: PhotoSize, crop: Crop): Crop {
  const zoom = between(crop.zoom, MIN_ZOOM, MAX_ZOOM),
    side = frameSide(photo, zoom),
    halfX = side / 2 / photo.width,
    halfY = side / 2 / photo.height;
  return {
    zoom,
    x: between(crop.x, halfX, 1 - halfX),
    y: between(crop.y, halfY, 1 - halfY),
  };
}

/** The square to copy out of the photo, in its pixels. */
export function sourceSquare(photo: PhotoSize, crop: Crop) {
  const c = clampCrop(photo, crop),
    side = frameSide(photo, c.zoom);
  return { left: c.x * photo.width - side / 2, top: c.y * photo.height - side / 2, side };
}

/**
 * Drags the photo under the frame. `dx` and `dy` are how far the photo moved, as a share of
 * the frame's size: dragging the photo to the right shows more of its left.
 */
export function moveCrop(photo: PhotoSize, crop: Crop, dx: number, dy: number): Crop {
  const side = frameSide(photo, crop.zoom);
  return clampCrop(photo, {
    zoom: crop.zoom,
    x: crop.x - (dx * side) / photo.width,
    y: crop.y - (dy * side) / photo.height,
  });
}

/** Zooms about the frame's centre. */
export const zoomCrop = (photo: PhotoSize, crop: Crop, zoom: number): Crop =>
  clampCrop(photo, { ...crop, zoom });

/** What an arrow key does: the view moves the way the arrow points. Null for any other key. */
export function keyMove(photo: PhotoSize, crop: Crop, key: string, large: boolean): Crop | null {
  const step = large ? KEY_STEP_LARGE : KEY_STEP;
  const by: Record<string, [number, number]> = {
    ArrowLeft: [step, 0],
    ArrowRight: [-step, 0],
    ArrowUp: [0, step],
    ArrowDown: [0, -step],
  };
  const move = by[key];
  return move ? moveCrop(photo, crop, move[0], move[1]) : null;
}

/** Why a chosen file cannot be used, in words; '' when it can. */
export function photoProblem(photo: PhotoSize | null): string {
  if (!photo || !(photo.width > 0) || !(photo.height > 0))
    return 'That file could not be opened as a picture. Choose a photo (JPEG or PNG).';
  if (Math.min(photo.width, photo.height) < PHOTO_MIN_SIDE)
    return 'That picture is too small. Choose one at least 64 pixels wide and tall.';
  return '';
}

/** What to say when the server refuses a picture or cannot be reached. */
export function saveProblem(code: string): string {
  if (code === 'FILE_TOO_LARGE') return 'That picture is too large to save. Try another photo.';
  if (code === 'VALIDATION_FAILED' || code === 'INVALID_REQUEST')
    return 'That picture could not be saved. Try another photo.';
  return 'Your picture could not be saved. Check your connection and try again.';
}

/** The first letter shown when there is no picture; '?' when there is no name either. */
export const initialOf = (name: string | null | undefined) =>
  (name ?? '').trim().slice(0, 1).toUpperCase() || '?';

/** One cached picture: a person's picture changes its version, never its content. */
export const pictureKey = (userId: string, version: number) => userId + ':' + version;

/** Bytes as base64 text. */
export function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
