// The Vault page: the documents by the month they were added, with a category filter, search
// and sort, and the one dialog or panel that is open (preview, upload, a confirmation).
import { useEffect, useId, useState } from 'react';
import type { Document, Group, Member, Task } from './api-types';
import { human, pageReader, readResponse, type ApiRequest, type RequestBody } from './api-response';
import { PageMore, useFocusedRecord, usePage, useSettling, type CareCommand } from './care-common';
import { DocumentCard, type DocumentAction } from './DocumentCard';
import { downloadDocument } from './document-download';
import { DocumentPreviewDialog } from './DocumentPreview';
import {
  caregiverNames,
  categories,
  categoryFilterLabels,
  groupByMonth,
  parseCategory,
  vaultFilterCount,
  type Category,
} from './document-rules.mts';
import { SearchField } from './ListControls';
import { dateSortLabels, parseDateSort, type DateSort } from './list-query.mts';
import { safeHandler } from './safe-handler';
import { useConfirm } from './ui/Dialog';
import { EmptyState } from './ui/EmptyState';
import { FilterPanel } from './ui/FilterPanel';
import { Icon } from './ui/Icon';
import { SkeletonCards } from './ui/Skeleton';
import { useNarrowScreen } from './ui/use-narrow-screen';
import { VaultUploadPanel } from './VaultUpload';

type VaultProps = {
  group: Group;
  tasks: Task[];
  members: Member[];
  me: string;
  stamp: string;
  disabled: boolean;
  request: ApiRequest;
  submit: (c: CareCommand) => Promise<boolean>;
  onError: (s: string) => void;
  fmt: (v: unknown) => string;
  setTransferBusy?: (b: boolean) => void;
  /** A document to show first, opened from the timeline or by its address. */
  focusDocumentId?: string;
  /** `gone`: it could not be read (no longer there, or no longer this person's to see). */
  onFocusClosed?: (gone?: boolean) => void;
};

const err = (e: unknown) =>
  e instanceof Error ? human(e.message) : 'Unable to complete document operation';

export function Vault(p: VaultProps) {
  const ids = useId();
  const [archived, setArchived] = useState(false),
    [category, setCategory] = useState<Category | ''>(''),
    [search, setSearch] = useState(''),
    [sort, setSort] = useState<DateSort>('newest'),
    [adding, setAdding] = useState(false),
    // The document uploaded last: set apart in the list until the filters change.
    [fresh, setFresh] = useState<Document | null>(null),
    [preview, setPreview] = useState<string | null>(null),
    [transfer, setTransfer] = useState(false);
  // On a phone the search stays on the page; category, order and archived records open in a
  // sheet, so that the first documents are on the first screen.
  const narrow = useNarrowScreen();
  const manager = ['PRIMARY_ADMIN', 'FAMILY_MEMBER'].includes(p.group.role),
    query = new URLSearchParams({
      archived: String(archived),
      ...(category ? { category } : {}),
      ...(search ? { q: search } : {}),
      ...(sort === 'newest' ? {} : { sort }),
    });
  const list = usePage(
    p,
    '/groups/' + p.group.id + '/documents?' + query.toString(),
    pageReader('DocumentPage'),
    true,
    // Another filter keeps the documents on screen, dimmed, until the new ones arrive.
    true,
  );
  const { isSettling, mark } = useSettling();
  const { confirm, dialog: question } = useConfirm();
  // The document a timeline entry or an address pointed at. Only its record is read here; its
  // content is read, and that read recorded, when the person presses Preview or Download.
  const focused = useFocusedRecord(
    p,
    p.focusDocumentId,
    (id) => readResponse(p.request, 'Document', '/documents/' + id),
    'That document is no longer available to you.',
    () => p.onFocusClosed?.(true),
  );
  const listed = p.focusDocumentId
    ? list.items.filter((d) => d.id !== p.focusDocumentId)
    : list.items;
  const disabled = p.disabled || transfer,
    filtered = !!category || !!search || archived,
    groups = groupByMonth(listed, p.group.timezone),
    // Every document on screen: the one shown first, then the list.
    shown = focused ? [focused, ...listed] : listed;
  // The preview stays only while its document is still listed for this person, unarchived and
  // unchanged: a refresh that no longer shows it (access lost, archived, replaced) closes it.
  const previewed = preview
    ? (shown.find((d) => d.id + ':' + d.version === preview && !d.isArchived) ?? null)
    : null;
  useEffect(() => {
    if (preview && list.settled && !previewed) setPreview(null);
  }, [preview, previewed, list.settled]);
  const clearFilters = () => {
    setCategory('');
    setSearch('');
    setArchived(false);
  };
  async function act(d: Document, suffix: string, method: string, body?: RequestBody) {
    const version = d.version;
    const ok = await p.submit({
      path: '/documents/' + d.id + suffix,
      method,
      body,
      version,
      key: crypto.randomUUID(),
      group: p.group.id,
    });
    if (ok) mark(d.id, version);
    return ok;
  }
  async function download(d: Document) {
    try {
      await downloadDocument(p.request, d);
    } catch (e) {
      p.onError(err(e));
    }
  }
  async function choose(d: Document, action: DocumentAction) {
    switch (action) {
      case 'preview':
        setPreview(d.id + ':' + d.version);
        return;
      case 'download':
        await download(d);
        return;
      case 'share':
        if (
          await confirm({
            title: 'Share with caregivers?',
            message:
              'Caregivers in this care circle will be able to open and download "' +
              d.title +
              '". ' +
              caregiverNames(p.members),
            confirmLabel: 'Share document',
          })
        )
          await act(d, '/sharing', 'PATCH', { sharedWithCaregivers: true });
        return;
      case 'unshare':
        if (
          await confirm({
            title: 'Stop sharing with caregivers?',
            message:
              'Caregivers will no longer be able to open or download "' +
              d.title +
              '". A copy someone already downloaded stays with them.',
            confirmLabel: 'Stop sharing',
          })
        )
          await act(d, '/sharing', 'PATCH', { sharedWithCaregivers: false });
        return;
      case 'archive':
        if (
          await confirm({
            title: 'Archive this document?',
            message:
              'Nobody will be able to open "' +
              d.title +
              '" once it is archived. It can be restored for 30 days; after that it is removed.',
            confirmLabel: 'Archive document',
            tone: 'danger',
          })
        )
          await act(d, '', 'DELETE');
        return;
      default:
        await act(d, '/restore', 'POST');
    }
  }
  const uploadButton = (label: string) => (
    <button
      type="button"
      className="primary with-icon"
      disabled={disabled}
      onClick={() => setAdding(true)}
    >
      <Icon name="upload" size={18} />
      {label}
    </button>
  );
  const chips = (
    <div className="category-chips" role="group" aria-label="Category">
      <button
        type="button"
        className={category === '' ? 'chip-toggle selected' : 'chip-toggle'}
        aria-pressed={category === ''}
        onClick={() => setCategory('')}
      >
        All
      </button>
      {categories.map((c) => (
        <button
          key={c}
          type="button"
          className={category === c ? 'chip-toggle selected' : 'chip-toggle'}
          aria-pressed={category === c}
          onClick={() => setCategory(parseCategory(c))}
        >
          {categoryFilterLabels[c]}
        </button>
      ))}
    </div>
  );
  const searchField = (
    <SearchField
      label="Search title"
      placeholder="Document title"
      value={search}
      onCommit={(v) => setSearch(v.trim())}
    />
  );
  const sortAndArchived = (
    <>
      <label>
        Sort by
        <select value={sort} onChange={(e) => setSort(parseDateSort(e.target.value))}>
          <option value="newest">{dateSortLabels.newest}</option>
          <option value="oldest">{dateSortLabels.oldest}</option>
        </select>
      </label>
      {manager && (
        <label className="inline-check toolbar-check">
          <input
            type="checkbox"
            checked={archived}
            onChange={(e) => setArchived(e.target.checked)}
          />
          Archived records
        </label>
      )}
    </>
  );
  const documentCard = (d: Document) => (
    <DocumentCard
      key={d.id}
      d={d}
      members={p.members}
      fmt={p.fmt}
      manage={
        p.group.role === 'PRIMARY_ADMIN' ||
        (p.group.role === 'FAMILY_MEMBER' && d.uploadedBy === p.me)
      }
      disabled={disabled || isSettling(d)}
      fresh={fresh?.id === d.id}
      onAction={safeHandler(p.onError, (action: DocumentAction) => choose(d, action))}
    />
  );
  return (
    <div className="stack vault">
      {p.focusDocumentId && (
        <section className="focus-panel" aria-label="Document opened from a link">
          <div className="section-head">
            <h2>Opened from a link</h2>
            <button type="button" onClick={() => p.onFocusClosed?.()}>
              Show all documents
            </button>
          </div>
          {focused ? documentCard(focused) : <article className="card">Loading document…</article>}
        </section>
      )}
      <article className="card">
        <div className="section-head">
          <div>
            <h2>Document vault</h2>
            <p className="muted">
              Private care records · Access controlled by your role and sharing settings.
            </p>
          </div>
          {uploadButton('Upload document')}
        </div>
        {/* A caregiver's private evidence is saved but never listed here: say so once. */}
        {fresh && p.group.role === 'CAREGIVER' && !fresh.sharedWithCaregivers && (
          <div className="record-outcome upload-receipt" role="status">
            <strong>{fresh.title}</strong>
            <p>
              Saved and attached to your handover. It is private, so it does not appear in this list
              and cannot be downloaded here.
            </p>
            <button type="button" onClick={() => setFresh(null)}>
              Dismiss
            </button>
          </div>
        )}
        {narrow ? (
          <>
            <div className="list-toolbar" role="group" aria-label="Search documents">
              {searchField}
            </div>
            <FilterPanel title="Filter documents" count={vaultFilterCount({ category, archived })}>
              {chips}
              <div className="list-toolbar" role="group" aria-label="Sort documents">
                {sortAndArchived}
              </div>
            </FilterPanel>
          </>
        ) : (
          <>
            {chips}
            <div className="list-toolbar" role="group" aria-label="Search and sort documents">
              {searchField}
              {sortAndArchived}
            </div>
          </>
        )}
      </article>
      {!list.settled && !list.items.length ? (
        <SkeletonCards label="Loading documents…" />
      ) : (
        <div
          className={'document-list' + (list.settled ? '' : ' refreshing')}
          aria-busy={!list.settled}
        >
          {groups.map((g) => (
            <section key={g.key} className="document-group" aria-labelledby={ids + g.key}>
              <h3 id={ids + g.key}>Added in {g.label}</h3>
              {g.items.map(documentCard)}
            </section>
          ))}
        </div>
      )}
      {list.settled && !list.items.length && (
        <article className="card">
          {list.failed ? (
            <EmptyState picture="failed" title="Documents could not be loaded.">
              Check the connection, then select Refresh.
            </EmptyState>
          ) : filtered ? (
            <EmptyState
              picture="no-match"
              title={
                archived && !category && !search
                  ? 'No archived documents.'
                  : 'No documents match this search.'
              }
              action={
                <button type="button" onClick={clearFilters}>
                  Show all documents
                </button>
              }
            />
          ) : p.group.role === 'CAREGIVER' ? (
            <EmptyState picture="documents" title="No documents are shared with you yet.">
              Documents an admin or family member shares with caregivers appear here.
            </EmptyState>
          ) : (
            <EmptyState
              picture="documents"
              title="No documents yet."
              action={uploadButton('Upload the first document')}
            >
              Keep prescriptions, reports, scans and insurance papers where the care circle can find
              them.
            </EmptyState>
          )}
        </article>
      )}
      <PageMore data={list} disabled={disabled} />
      {question}
      {previewed && (
        <DocumentPreviewDialog
          key={previewed.id + ':' + previewed.version}
          document={previewed}
          request={p.request}
          close={() => setPreview(null)}
        >
          <button
            type="button"
            disabled={disabled}
            onClick={safeHandler(p.onError, () => download(previewed))}
          >
            Download
          </button>
        </DocumentPreviewDialog>
      )}
      {adding && (
        <VaultUploadPanel
          group={p.group}
          tasks={p.tasks}
          me={p.me}
          request={p.request}
          disabled={p.disabled}
          onError={p.onError}
          setTransferBusy={(b) => {
            setTransfer(b);
            p.setTransferBusy?.(b);
          }}
          onCommitted={(d) => {
            setFresh(d);
            setAdding(false);
            void list.load();
          }}
          close={() => setAdding(false)}
        />
      )}
    </div>
  );
}
