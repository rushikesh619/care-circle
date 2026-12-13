import React, { useEffect, useRef, useState } from 'react';
import type { ApiRequest } from './api-response';
import type { Document } from './api-types';
import {
  maxPreviewBytes,
  maxPreviewPixels,
  previewDimensions,
  previewMime,
} from './preview-rules.mts';
import { useLatestCallback } from './use-latest-callback';

export function DocumentPreview({
  document: d,
  request,
  close,
}: {
  document: Document;
  request: ApiRequest;
  close: () => void;
}) {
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
    <section className="document-preview" aria-label="Document image preview">
      <div className="section-head">
        <h4>Image preview</h4>
        <button type="button" onClick={close}>
          Close preview
        </button>
      </div>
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
    </section>
  );
}
