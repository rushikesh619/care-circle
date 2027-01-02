// A handover's documents: what is needed before the task and the completion evidence.
import { useState } from 'react';
import type { Document } from './api-types';
import { readResponse } from './api-response';
import { title, type CareProps } from './care-common';
import { DocumentPreview } from './DocumentPreview';
import { categoryLabel, displayDate, sizeText } from './document-rules.mts';
import { previewKind, previewLabel } from './pdf-rules.mts';
import { safeHandler } from './safe-handler';
import { downloadDocument } from './document-download';

type LinkedDoc = { id: string; role: string; doc: Document | null };
/**
 * A handover's documents (needed before the task, and completion evidence), each named by its
 * title with Preview image or Preview PDF, and Download. Loaded only when opened, so a long
 * handover list does not fetch every document up front.
 */
export function LinkedDocuments({
  p,
  disabled,
  before,
  evidence,
}: {
  p: CareProps;
  disabled: boolean;
  before: string[];
  evidence: string[];
}) {
  const ids = [
    ...before.map((id) => ({ id, role: 'Needed for this task' })),
    ...evidence
      .filter((id) => !before.includes(id))
      .map((id) => ({ id, role: 'Completion evidence' })),
  ];
  const key = ids.map((x) => x.id).join(',');
  const [docs, setDocs] = useState<LinkedDoc[] | null>(null),
    [loadedKey, setLoadedKey] = useState(''),
    [loading, setLoading] = useState(false),
    [preview, setPreview] = useState<string | null>(null);
  if (docs && loadedKey !== key) {
    // The handover's links changed (correction, refresh): drop the stale list.
    setDocs(null);
    setPreview(null);
  }
  if (!ids.length) return null;
  const open = async () => {
    setLoading(true);
    try {
      const list = await Promise.all(
        ids.map(async (x) => {
          try {
            return { ...x, doc: await readResponse(p.request, 'Document', '/documents/' + x.id) };
          } catch {
            return { ...x, doc: null };
          }
        }),
      );
      setDocs(list);
      setLoadedKey(key);
    } finally {
      setLoading(false);
    }
  };
  return (
    <div className="linked-docs">
      <button
        type="button"
        disabled={disabled || loading}
        aria-expanded={!!docs}
        onClick={safeHandler(p.onError, () => (docs ? setDocs(null) : open()))}
      >
        {loading
          ? 'Loading documents…'
          : (docs ? 'Hide' : 'Show') + ' linked documents (' + ids.length + ')'}
      </button>
      {docs && (
        <ul className="linked-doc-list">
          {docs.map(({ id, role, doc: d }) => {
            const kind = d ? previewKind(d.mimeType) : null;
            return (
              <li key={id}>
                <div className="linked-doc-head">
                  <strong>{d ? d.title : 'Document unavailable'}</strong>
                  <span className="status tone-neutral">{role}</span>
                </div>
                {d ? (
                  <p className="muted">
                    {categoryLabel(d.category)} · {displayDate(d.documentDate)} ·{' '}
                    {sizeText(d.sizeBytes)}
                    {d.isArchived ? ' · Archived' : ''}
                  </p>
                ) : (
                  <p className="muted">It may have been archived or not shared with you.</p>
                )}
                {d && !d.isArchived && preview === id && (
                  <DocumentPreview
                    key={d.id + ':' + d.version}
                    document={d}
                    request={p.request}
                    close={() => setPreview(null)}
                  />
                )}
                {d && !d.isArchived && (
                  <div className="actions">
                    {kind && (
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => setPreview(preview === id ? null : id)}
                      >
                        {preview === id ? 'Hide preview' : previewLabel(kind)}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={disabled}
                      aria-label={'Download ' + d.title}
                      onClick={safeHandler(p.onError, async () => {
                        try {
                          await downloadDocument(p.request, d);
                        } catch (e) {
                          p.onError(e instanceof Error ? title(e.message) : 'Download failed');
                        }
                      })}
                    >
                      Download
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
