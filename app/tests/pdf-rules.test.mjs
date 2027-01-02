import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NotPdfError,
  clampPage,
  maxPageHeight,
  maxPagePoints,
  maxPageScale,
  maxPageWidth,
  maxPdfBytes,
  pageCanvasSize,
  pageCount,
  pageStatus,
  pdfMime,
  pdfProblem,
  pdfProblems,
  pdfSignature,
  previewKind,
  previewLabel,
} from '../src/pdf-rules.mts';

const bytes = (text) => new TextEncoder().encode(text);

test('previewKind: images and PDFs can be previewed, WebP and anything else cannot', () => {
  assert.equal(previewKind('image/png'), 'image');
  assert.equal(previewKind('image/jpeg'), 'image');
  assert.equal(previewKind('application/pdf'), 'pdf');
  assert.equal(previewKind('image/webp'), null);
  assert.equal(previewKind('text/html'), null);
  assert.equal(previewKind(''), null);
  assert.equal(pdfMime('application/pdf'), true);
  assert.equal(pdfMime('application/PDF'), false);
});

test('previewLabel names the kind of preview on its button', () => {
  assert.equal(previewLabel('image'), 'Preview image');
  assert.equal(previewLabel('pdf'), 'Preview PDF');
});

test('a PDF may be as large as any other stored file', () => {
  assert.equal(maxPdfBytes, 15 * 1024 * 1024);
});

test('pdfSignature: finds the signature at the start or within the first 1024 bytes', () => {
  assert.equal(pdfSignature(bytes('%PDF-1.7\n')), true);
  assert.equal(pdfSignature(bytes('\n\n%PDF-2.0')), true);
  const late = new Uint8Array(1024);
  late.set(bytes('%PDF-'), 1019);
  assert.equal(pdfSignature(late), true);
});

test('pdfSignature: refuses other files, short files and a signature that comes too late', () => {
  assert.equal(pdfSignature(bytes('<html><body>%PD</body></html>')), false);
  assert.equal(pdfSignature(bytes('%PDF')), false);
  assert.equal(pdfSignature(new Uint8Array(0)), false);
  assert.equal(pdfSignature(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])), false);
  const tooLate = new Uint8Array(2000);
  tooLate.set(bytes('%PDF-'), 1020);
  assert.equal(pdfSignature(tooLate), false);
});

test('pageCanvasSize: an A4 page fills the allowed width', () => {
  const size = pageCanvasSize(595, 842);
  assert.equal(size.width, maxPageWidth);
  assert.equal(size.height, Math.floor(842 * (maxPageWidth / 595)));
  assert.ok(size.height <= maxPageHeight);
  assert.ok(Math.abs(size.scale - maxPageWidth / 595) < 1e-9);
});

test('pageCanvasSize: a tall page is limited by height, a wide one by width', () => {
  const tall = pageCanvasSize(200, 2000);
  assert.equal(tall.height, maxPageHeight);
  assert.equal(tall.width, 240);
  const wide = pageCanvasSize(842, 595);
  assert.equal(wide.width, maxPageWidth);
  assert.ok(wide.height < maxPageHeight);
});

test('pageCanvasSize: a small page is enlarged only so far, a huge one is reduced', () => {
  const small = pageCanvasSize(100, 50);
  assert.equal(small.scale, maxPageScale);
  assert.deepEqual([small.width, small.height], [400, 200]);
  const huge = pageCanvasSize(maxPagePoints, maxPagePoints);
  assert.equal(huge.width, maxPageWidth);
  assert.equal(huge.height, maxPageWidth);
  assert.ok(huge.scale < 1);
});

test('pageCanvasSize: refuses sizes that are not usable page sizes', () => {
  for (const [width, height] of [
    [0, 842],
    [595, 0.5],
    [-595, 842],
    [Number.NaN, 842],
    [595, Number.POSITIVE_INFINITY],
    [maxPagePoints + 1, 842],
  ])
    assert.throws(() => pageCanvasSize(width, height), /Unsupported page size/);
});

test('pageCount: accepts whole positive numbers only', () => {
  assert.equal(pageCount(1), 1);
  assert.equal(pageCount(240), 240);
  for (const value of [0, -1, 1.5, Number.NaN, '3', null, undefined])
    assert.throws(() => pageCount(value), /Unsupported page count/);
});

test('clampPage keeps the page inside the document', () => {
  assert.equal(clampPage(0, 5), 1);
  assert.equal(clampPage(3, 5), 3);
  assert.equal(clampPage(6, 5), 5);
  assert.equal(clampPage(2.5, 5), 1);
  assert.equal(clampPage(1, 0), 1);
});

test('pageStatus reads as a sentence fragment for the page counter', () => {
  assert.equal(pageStatus(2, 5), 'Page 2 of 5');
});

test('pdfProblem: a locked file, an unreadable file and anything else each get their own words', () => {
  const named = (name) => Object.assign(new Error('x'), { name });
  assert.equal(pdfProblem(named('PasswordException')), pdfProblems.locked);
  assert.equal(pdfProblem(named('InvalidPDFException')), pdfProblems.unreadable);
  assert.equal(pdfProblem(new NotPdfError('Not a PDF')), pdfProblems.unreadable);
  assert.equal(pdfProblem(new Error('network')), pdfProblems.unavailable);
  assert.equal(pdfProblem('text'), pdfProblems.unavailable);
  assert.equal(pdfProblem(undefined), pdfProblems.unavailable);
  assert.match(pdfProblems.locked, /Download/);
  assert.match(pdfProblems.unreadable, /Download/);
});
