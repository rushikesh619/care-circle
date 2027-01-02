// The only module that loads the bundled PDF viewer (pdf.js). It is imported on demand, so the
// viewer is downloaded the first time someone previews a PDF and not with the app.
//
// Rules (docs/04, "PDF preview"): the file's bytes are handed over in memory and never given a
// URL; every page is drawn to a canvas, so links, form fields and scripts inside the file have
// nothing to run in; XFA forms are off; WebAssembly is off, because the page's security policy
// refuses it and the viewer's plain-JavaScript image decoders then run the same way everywhere.
// The "legacy" build is used so that phones a few years old can still open a preview.
import {
  AnnotationMode,
  getDocument,
  GlobalWorkerOptions,
  version,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { pageCanvasSize } from './pdf-rules.mts';
import { maxPreviewPixels } from './preview-rules.mts';

// Fonts, character maps and image decoders the viewer fetches by name when a file needs them.
// The build copies them next to the app under the viewer's version (see vite.config.ts).
const files = import.meta.env.DEV
  ? '/node_modules/pdfjs-dist/'
  : import.meta.env.BASE_URL + 'assets/pdfjs-' + version + '/';

GlobalWorkerOptions.workerSrc = workerUrl;

export type PageDrawing = {
  /** Settles when the page is on the canvas; rejects when drawing fails or is cancelled. */
  done: Promise<void>;
  cancel: () => void;
};
export type OpenPdf = {
  pages: number;
  /** Draws one page, numbered from 1, sized by `pageCanvasSize`. One drawing at a time. */
  draw: (page: number, canvas: HTMLCanvasElement) => PageDrawing;
  /** Stops the viewer's worker and releases the file. */
  close: () => Promise<void>;
};

export async function openPdf(data: Uint8Array): Promise<OpenPdf> {
  const task = getDocument({
    data,
    cMapUrl: files + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: files + 'standard_fonts/',
    wasmUrl: files + 'wasm/',
    useWasm: false,
    enableXfa: false,
    disableWorkerRendering: true,
    maxImageSize: maxPreviewPixels,
    verbosity: 0,
  });
  try {
    const pdf = await task.promise;
    return {
      pages: pdf.numPages,
      draw(number, canvas) {
        let cancelled = false,
          stop: (() => void) | undefined;
        const done = (async () => {
          const page = await pdf.getPage(number);
          if (cancelled) return;
          const natural = page.getViewport({ scale: 1 });
          const size = pageCanvasSize(natural.width, natural.height);
          canvas.width = size.width;
          canvas.height = size.height;
          const rendering = page.render({
            canvas,
            viewport: page.getViewport({ scale: size.scale }),
            // Stamps, signatures and filled-in form values are drawn as part of the picture.
            annotationMode: AnnotationMode.ENABLE,
          });
          stop = () => rendering.cancel();
          try {
            await rendering.promise;
          } finally {
            page.cleanup();
          }
        })();
        return {
          done,
          cancel() {
            cancelled = true;
            stop?.();
          },
        };
      },
      close: () => task.destroy(),
    };
  } catch (error) {
    await task.destroy().catch(() => undefined);
    throw error;
  }
}
