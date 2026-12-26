import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ApiRequest } from './api-response';
import type { Document } from './api-types';
import { PdfPages } from './PdfPages';
import { previewKind } from './pdf-rules.mts';
import {
  maxPreviewBytes,
  maxPreviewPixels,
  previewDimensions,
  previewMime,
} from './preview-rules.mts';
import { Dialog } from './ui/Dialog';
import { useLatestCallback } from './use-latest-callback';

/**
 * The reduced-size image of one document, drawn to a canvas from the authorized content. It is
 * fetched again for another document or version, and cleared when it leaves the screen.
 */
function DocumentImage({ document: d, request }: { document: Document; request: ApiRequest }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const fetchContent = useLatestCallback((signal: AbortSignal) =>
    request('/documents/' + d.id + '/content', { signal }),
  );
  useEffect(() => {
    const controller = new AbortController();
    const target = canvas.current;
    let active = true;
    void (async () => {
      let bitmap: ImageBitmap | undefined;
      try {
        const blob = await fetchContent(
          AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]),
        );
        if (!active) return;
        if (
          !(blob instanceof Blob) ||
          !previewMime(d.mimeType) ||
          blob.type !== d.mimeType ||
          blob.size !== d.sizeBytes ||
          blob.size > maxPreviewBytes
        )
          throw new Error('Invalid preview response');
        const bounds = previewDimensions(await blob.arrayBuffer(), d.mimeType);
        if (!active) return;
        bitmap = await createImageBitmap(blob);
        if (!active || !target) return;
        const sameDimensions =
          (bitmap.width === bounds.width && bitmap.height === bounds.height) ||
          (bitmap.width === bounds.height && bitmap.height === bounds.width);
        if (!sameDimensions || bitmap.width * bitmap.height > maxPreviewPixels)
          throw new Error('Unexpected image dimensions');
        const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
        target.width = Math.max(1, Math.round(bitmap.width * scale));
        target.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = target.getContext('2d');
        if (!context) throw new Error('Image rendering unavailable');
        context.drawImage(bitmap, 0, 0, target.width, target.height);
        setStatus('ready');
      } catch {
        if (active) setStatus('error');
      } finally {
        bitmap?.close();
      }
    })();
    return () => {
      active = false;
      controller.abort();
      if (target) {
        target.width = 0;
        target.height = 0;
      }
    };
  }, [d.id, d.mimeType, d.sizeBytes, d.version, fetchContent]);
  return (
    <>
      {status === 'loading' && <p role="status">Loading authorized image…</p>}
      {status === 'error' && (
        <p role="alert">
          Preview unavailable. Refresh your authorized records or use Download if permitted.
        </p>
      )}
      <canvas
        ref={canvas}
        hidden={status !== 'ready'}
        role="img"
        aria-label="Preview of the selected document"
      />
      <p className="muted">Reduced-size preview only. Not for diagnostic interpretation.</p>
    </>
  );
}

type PreviewProps = { document: Document; request: ApiRequest; close: () => void };

/** The reduced-size image, or the pages of a PDF, whichever the document is. */
function PreviewContent({ document: d, request }: { document: Document; request: ApiRequest }) {
  return previewKind(d.mimeType) === 'pdf' ? (
    <PdfPages document={d} request={request} />
  ) : (
    <DocumentImage document={d} request={request} />
  );
}

/** The preview inside a list or panel, with its own Close button. */
export function DocumentPreview({ document: d, request, close }: PreviewProps) {
  const pdf = previewKind(d.mimeType) === 'pdf';
  return (
    <section
      className="document-preview"
      aria-label={pdf ? 'Document PDF preview' : 'Document image preview'}
    >
      <div className="section-head">
        <h4>{pdf ? 'PDF preview' : 'Image preview'}</h4>
        <button type="button" onClick={close}>
          Close preview
        </button>
      </div>
      <PreviewContent document={d} request={request} />
    </section>
  );
}

/** The preview in a dialog over the page, so it does not stretch the list it was opened from. */
export function DocumentPreviewDialog({
  document: d,
  request,
  close,
  children,
}: PreviewProps & {
  /** More buttons next to Close preview. */
  children?: ReactNode;
}) {
  return (
    <Dialog title={d.title} size="wide" className="preview-dialog" onClose={close}>
      <div className="document-preview-frame">
        <PreviewContent document={d} request={request} />
      </div>
      <div className="actions ui-dialog-actions">
        {children}
        <button type="button" className="primary" onClick={close}>
          Close preview
        </button>
      </div>
    </Dialog>
  );
}
