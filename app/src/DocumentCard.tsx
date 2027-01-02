// One document in the vault list: what it is, when, how big, who can open it, and its actions.
// One main button (Preview image, Preview PDF, Download or Restore) and a menu for the rest.
import { useId } from 'react';
import type { Document, Member } from './api-types';
import {
  categoryLabel,
  displayDate,
  isImage,
  sharing,
  sizeText,
  typeLabel,
} from './document-rules.mts';
import { enumLabel } from './list-query.mts';
import { previewKind, previewLabel } from './pdf-rules.mts';
import { Icon } from './ui/Icon';
import { Menu, type MenuItem } from './ui/Menu';

export type DocumentAction = 'preview' | 'download' | 'share' | 'unshare' | 'archive' | 'restore';

/** What this person may do with a document, the main action first. */
export function documentActions(d: Document, manage: boolean): DocumentAction[] {
  if (d.isArchived) return manage ? ['restore'] : [];
  return [
    ...(previewKind(d.mimeType) ? (['preview'] as const) : []),
    'download',
    ...(manage ? ([d.sharedWithCaregivers ? 'unshare' : 'share', 'archive'] as const) : []),
  ];
}

const labels: Record<Exclude<DocumentAction, 'preview'>, string> = {
  download: 'Download',
  share: 'Share with caregivers',
  unshare: 'Stop sharing with caregivers',
  archive: 'Archive',
  restore: 'Restore',
};
const label = (action: DocumentAction, d: Document) =>
  action === 'preview' ? previewLabel(previewKind(d.mimeType) ?? 'image') : labels[action];

export function DocumentCard({
  d,
  members,
  fmt,
  manage,
  disabled,
  fresh,
  onAction,
}: {
  d: Document;
  members: readonly Member[];
  fmt: (v: unknown) => string;
  /** This person may share, archive and restore the document. */
  manage: boolean;
  disabled: boolean;
  /** Just uploaded: set apart until the notice about it is dismissed. */
  fresh: boolean;
  onAction: (action: DocumentAction) => void;
}) {
  const headingId = useId();
  const who = sharing(d),
    [primary, ...others] = documentActions(d, manage);
  const items: MenuItem[] = others.map((action) => {
    const item: MenuItem = {
      id: action,
      label: label(action, d),
      onSelect: () => onAction(action),
    };
    if (action === 'archive') item.tone = 'danger';
    return item;
  });
  return (
    <article
      className={
        'card document-card' +
        (d.isArchived ? ' document-archived' : '') +
        (fresh ? ' document-new' : '')
      }
      aria-labelledby={headingId}
    >
      <div className="document-head">
        <span
          className={'document-type' + (isImage(d.mimeType) ? ' document-type-image' : '')}
          aria-hidden="true"
        >
          <Icon name={isImage(d.mimeType) ? 'image' : 'file'} size={22} />
        </span>
        <div className="document-title">
          <h4 id={headingId}>{d.title}</h4>
          <p className="document-meta">
            {categoryLabel(d.category)} · {displayDate(d.documentDate)} · {typeLabel(d.mimeType)} ·{' '}
            {sizeText(d.sizeBytes)}
          </p>
        </div>
        <span className={'status with-icon tone-' + who.tone}>
          <Icon name={who.icon} size={16} />
          {who.label}
        </span>
      </div>
      <p className="muted document-uploaded">
        Uploaded by {members.find((m) => m.userId === d.uploadedBy)?.name || 'Member'} ·{' '}
        {fmt(d.createdAt)}
      </p>
      {d.summary && (
        <div className="record-outcome">
          <small>{d.summaryProvenance ? enumLabel(d.summaryProvenance) : 'Summary'}</small>
          <p>{d.summary}</p>
        </div>
      )}
      {d.isArchived && d.purgeAfter && (
        <p className="muted">Can be restored until {fmt(d.purgeAfter)}.</p>
      )}
      {primary && (
        <div className="actions document-actions">
          <button
            type="button"
            className={primary === 'restore' ? undefined : 'primary'}
            disabled={disabled}
            onClick={() => onAction(primary)}
          >
            {label(primary, d)}
          </button>
          {items.length > 0 && (
            <Menu
              trigger={<Icon name="more" />}
              triggerLabel={'More actions for ' + d.title}
              menuLabel="Document actions"
              groups={[{ items }]}
              align="end"
              disabled={disabled}
              className="document-menu"
            />
          )}
        </div>
      )}
    </article>
  );
}
