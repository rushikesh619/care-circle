// A PDF shown one page at a time as a picture, before it is downloaded. The content is read once
// through the authorized gateway when the preview opens; turning pages reads nothing more.
import { useEffect, useRef, useState } from 'react';
import type { ApiRequest } from './api-response';
import type { Document } from './api-types';
import type { OpenPdf, PageDrawing } from './pdf-engine';
import {
  NotPdfError,
  clampPage,
  maxPdfBytes,
  pageCount,
  pageStatus,
  pdfMime,
  pdfProblem,
  pdfSignature,
} from './pdf-rules.mts';
import { useLatestCallback } from './use-latest-callback';

type Ready = { status: 'ready'; pages: number };
type Failed = { status: 'error'; message: string };
type State = { status: 'loading' } | Ready | Failed;

export function PdfPages({ document: d, request }: { document: Document; request: ApiRequest }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const opened = useRef<OpenPdf | null>(null);
  // One page is drawn at a time: the viewer refuses two drawings on one canvas.
  const turn = useRef<Promise<void>>(Promise.resolve());
  const [state, setState] = useState<State>({ status: 'loading' });
  const [page, setPage] = useState(1);
  // The page that is on the canvas now; it trails `page` while the next one is being drawn.
  const [drawn, setDrawn] = useState(0);
  const fetchContent = useLatestCallback((signal: AbortSignal) =>
    request('/documents/' + d.id + '/content', { signal }),
  );

  useEffect(() => {
    const controller = new AbortController();
    const target = canvas.current;
    let active = true,
      pdf: OpenPdf | undefined;
    void (async () => {
      try {
        const blob = await fetchContent(
          AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]),
        );
        if (!active) return;
        if (
          !(blob instanceof Blob) ||
          !pdfMime(d.mimeType) ||
          blob.type !== d.mimeType ||
          blob.size !== d.sizeBytes ||
          blob.size > maxPdfBytes
        )
          throw new Error('Invalid preview response');
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (!pdfSignature(bytes)) throw new NotPdfError('Not a PDF');
        const { openPdf } = await import('./pdf-engine');
        if (!active) return;
        pdf = await openPdf(bytes);
        if (!active) {
          void pdf.close().catch(() => undefined);
          return;
        }
        const pages = pageCount(pdf.pages);
        opened.current = pdf;
        setState({ status: 'ready', pages });
      } catch (error) {
        if (active) setState({ status: 'error', message: pdfProblem(error) });
      }
    })();
    return () => {
      active = false;
      controller.abort();
      opened.current = null;
      void pdf?.close().catch(() => undefined);
      if (target) {
        target.width = 0;
        target.height = 0;
      }
    };
  }, [d.id, d.mimeType, d.sizeBytes, d.version, fetchContent]);

  const ready = state.status === 'ready';
  useEffect(() => {
    const target = canvas.current,
      pdf = opened.current;
    if (!ready || !target || !pdf) return;
    let active = true,
      current: PageDrawing | undefined;
    turn.current = turn.current.then(async () => {
      if (!active) return;
      current = pdf.draw(page, target);
      try {
        await current.done;
        if (active) setDrawn(page);
      } catch (error) {
        if (active) setState({ status: 'error', message: pdfProblem(error) });
      }
    });
    return () => {
      active = false;
      current?.cancel();
    };
  }, [ready, page]);

  const pages = ready ? state.pages : 1;
  const go = (next: number) => {
    setPage(clampPage(next, pages));
    canvas.current?.closest('.ui-dialog-body')?.scrollTo({ top: 0 });
  };
  return (
    <>
      {state.status === 'loading' && <p role="status">Loading authorized PDF…</p>}
      {state.status === 'error' && <p role="alert">{state.message}</p>}
      {ready && pages > 1 && (
        <div className="pdf-pages" role="group" aria-label="Pages">
          <button
            type="button"
            aria-label="Previous page"
            disabled={page <= 1}
            onClick={() => go(page - 1)}
          >
            Previous
          </button>
          <p role="status">{pageStatus(page, pages)}</p>
          <button
            type="button"
            aria-label="Next page"
            disabled={page >= pages}
            onClick={() => go(page + 1)}
          >
            Next
          </button>
        </div>
      )}
      <canvas
        ref={canvas}
        className="pdf-page"
        hidden={!ready}
        role="img"
        aria-busy={drawn !== page}
        aria-label={
          pages > 1
            ? pageStatus(page, pages) + ' of the selected document'
            : 'Preview of the selected document'
        }
      />
      <p className="muted">
        A picture of each page: links and form fields do not work here. Download the file to select
        text, zoom in or use a screen reader. Not for diagnostic interpretation.
      </p>
    </>
  );
}
