// Checks and sizes for the PDF preview. Each page is drawn to a canvas by the bundled viewer
// (see pdf-engine.ts); nothing here reads PDF content beyond the file signature.
import { maxPreviewBytes, previewMime } from './preview-rules.mts';

export const pdfMime = (mime: string) => mime === 'application/pdf';

export type PreviewKind = 'image' | 'pdf';
/** How a stored file can be shown before it is downloaded, if at all. */
export const previewKind = (mime: string): PreviewKind | null =>
  previewMime(mime) ? 'image' : pdfMime(mime) ? 'pdf' : null;
export const previewLabel = (kind: PreviewKind) =>
  kind === 'pdf' ? 'Preview PDF' : 'Preview image';

export const maxPdfBytes = maxPreviewBytes;
// A drawn page is at most this many canvas pixels each way: enough to read an A4 page at the
// full width of the preview dialog on a sharp screen, about 3.6 megapixels.
export const maxPageWidth = 1600;
export const maxPageHeight = 2400;
// A small page (a label, a receipt) is enlarged at most this many times.
export const maxPageScale = 4;
// The PDF format allows pages up to 14,400 points (200 inches) each way.
export const maxPagePoints = 14400;

const signature = [0x25, 0x50, 0x44, 0x46, 0x2d];
/** A PDF carries "%PDF-" within its first 1024 bytes; readers accept a few bytes before it. */
export function pdfSignature(bytes: Uint8Array) {
  const last = Math.min(bytes.length - signature.length, 1024 - signature.length);
  for (let start = 0; start <= last; start++)
    if (signature.every((byte, i) => bytes[start + i] === byte)) return true;
  return false;
}

/** The canvas size and scale for a page of the given size in points. */
export function pageCanvasSize(width: number, height: number) {
  const usable = (side: number) => Number.isFinite(side) && side >= 1 && side <= maxPagePoints;
  if (!usable(width) || !usable(height)) throw new Error('Unsupported page size');
  const scale = Math.min(maxPageWidth / width, maxPageHeight / height, maxPageScale);
  return {
    scale,
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  };
}

export function pageCount(pages: unknown) {
  if (typeof pages !== 'number' || !Number.isInteger(pages) || pages < 1)
    throw new Error('Unsupported page count');
  return pages;
}
export const clampPage = (page: number, pages: number) =>
  Math.min(Math.max(1, Number.isInteger(page) ? page : 1), Math.max(1, pages));
export const pageStatus = (page: number, pages: number) => 'Page ' + page + ' of ' + pages;

/** Thrown before the viewer is loaded when the file does not carry the PDF signature. */
export class NotPdfError extends Error {
  override name = 'InvalidPDFException';
}

export const pdfProblems = {
  locked: 'This PDF is locked with a password, so it cannot be previewed. Download it to open it.',
  unreadable: 'This file could not be read as a PDF. Download it to check the original.',
  unavailable: 'Preview unavailable. Refresh your authorized records or use Download if permitted.',
};
/** What to tell the person when a PDF cannot be shown, from the name of the error. */
export function pdfProblem(error: unknown) {
  const name = error instanceof Error ? error.name : '';
  if (name === 'PasswordException') return pdfProblems.locked;
  if (name === 'InvalidPDFException') return pdfProblems.unreadable;
  return pdfProblems.unavailable;
}
