import { safeHandler } from './safe-handler';
import { useWording } from './app-mode-store';
import React, { useEffect, useRef, useState } from 'react';
import { dateSortLabels, parseDateSort, type DateSort } from './list-query.mts';
import type { CareCommand } from './care-common';
import type { Group, Task, Member, Document, Upload } from './api-types';
import { human, readResponse, type ApiRequest, type RequestBody } from './api-response';
import { useLatestCallback } from './use-latest-callback';
import { DocumentPreview } from './DocumentPreview';
import { previewMime } from './preview-rules.mts';
type UploadProps = {
  group: Group;
  tasks?: Task[];
  task?: Task;
  me: string;
  request: ApiRequest;
  disabled: boolean;
  onError: (s: string) => void;
  onCommitted: (d: Document) => void;
  setTransferBusy?: (b: boolean) => void;
};
const cats = [
  'PRESCRIPTION',
  'LAB_REPORT',
  'DISCHARGE_SUMMARY',
  'SCAN_IMAGING',
  'INSURANCE',
  'OTHER',
];
const mime = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const label = human;
const err = (e: unknown) =>
  e instanceof Error ? label(e.message) : 'Unable to complete document operation';
const hash = async (f: File) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer())))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
const today = (zone: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
export async function downloadDocument(request: ApiRequest, d: Document) {
  const blob = await request('/documents/' + d.id + '/content', {
    signal: AbortSignal.timeout(120000),
  });
  if (!(blob instanceof Blob)) throw Error('Invalid document response');
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download =
      'carecircle-document.' +
      (
        {
          'application/pdf': 'pdf',
          'image/jpeg': 'jpg',
          'image/png': 'png',
          'image/webp': 'webp',
        } as Record<string, string>
      )[d.mimeType];
    a.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
export function VaultUpload(p: UploadProps) {
  const copy = useWording();
  const [file, setFile] = useState<File | null>(null),
    [title, setTitle] = useState(''),
    [category, setCategory] = useState('OTHER'),
    [date, setDate] = useState(() => today(p.group.timezone)),
    [summary, setSummary] = useState(''),
    [provenance, setProvenance] = useState('USER_ENTERED'),
    [shared, setShared] = useState(false),
    [ack, setAck] = useState(false),
    [taskId, setTaskId] = useState(p.task?.id || ''),
    [busy, setBusy] = useState(false),
    [stage, setStage] = useState(''),
    [configured, setConfigured] = useState<boolean | null>(null),
    [virusScanning, setVirusScanning] = useState(true);
  const flight = useRef<{
      begin: string;
      validate: string;
      commit: string;
      session?: Upload;
      started?: boolean;
      meta?: RequestBody;
      commitBody?: RequestBody;
    } | null>(null),
    mounted = useRef(true);
  const readStatus = useLatestCallback(() =>
    readResponse(p.request, 'VaultStatus', '/groups/' + p.group.id + '/vault-status'),
  );
  useEffect(() => {
    mounted.current = true;
    let live = true;
    readStatus()
      .then((r) => {
        if (!live) return;
        setConfigured(r.enabled);
        setVirusScanning(r.virusScanning !== false);
      })
      .catch(() => {
        if (live) setConfigured(false);
      });
    return () => {
      live = false;
      mounted.current = false;
    };
  }, [p.group.id, readStatus]);
  const tasks = (p.task ? [p.task] : p.tasks || []).filter(
    (t) =>
      t.assigneeId === p.me &&
      t.assignmentStatus === 'ACCEPTED' &&
      !['COMPLETED', 'CANCELLED'].includes(t.executionStatus),
  );
  const caregiver = p.group.role === 'CAREGIVER',
    manager = ['PRIMARY_ADMIN', 'FAMILY_MEMBER'].includes(p.group.role),
    fixed = !!flight.current;
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || p.disabled || !file || !ack || !configured) return;
    if (!mime.includes(file.type) || file.size < 1 || file.size > 15 * 1024 * 1024) {
      p.onError('Select PDF, JPEG, PNG or WebP up to 15 MiB.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today(p.group.timezone)) {
      p.onError('The document date cannot be in the future.');
      return;
    }
    const t = tasks.find((t) => t.id === taskId);
    if ((caregiver || p.task) && !t) {
      p.onError('Select your current accepted task.');
      return;
    }
    setBusy(true);
    p.setTransferBusy?.(true);
    try {
      const cmd =
        flight.current ??
        (flight.current = {
          begin: crypto.randomUUID(),
          validate: crypto.randomUUID(),
          commit: crypto.randomUUID(),
        });
      if (!cmd.meta)
        cmd.meta = {
          fileName: file.name.slice(0, 200),
          mimeType: file.type,
          sizeBytes: file.size,
          checksum: await hash(file),
          ...(t ? { linkedTaskId: t.id, assignmentVersion: t.assignmentVersion } : {}),
        };
      if (!cmd.commitBody)
        cmd.commitBody = {
          title: title.trim(),
          category,
          documentDate: date,
          sharedWithCaregivers: manager && shared,
          ...(summary.trim() ? { summary: summary.trim(), summaryProvenance: provenance } : {}),
        };
      if (cmd.session) {
        setStage('Checking upload status…');
        cmd.session = await readResponse(p.request, 'Upload', '/upload-sessions/' + cmd.session.id);
      }
      if (!cmd.session || (cmd.session.state === 'PENDING' && !cmd.started)) {
        setStage('Preparing secure upload…');
        cmd.session = await readResponse(
          p.request,
          'Upload',
          '/groups/' + p.group.id + '/documents/presign-upload',
          {
            method: 'POST',
            headers: { 'Idempotency-Key': cmd.begin },
            body: JSON.stringify(cmd.meta),
          },
        );
      }
      if (!cmd.session) throw Error('Upload session not confirmed');
      if (cmd.session.state === 'PENDING' && !cmd.started) {
        if (!cmd.session.uploadUrl || !cmd.session.formFields)
          throw Error('Upload policy not confirmed');
        const u = new URL(cmd.session.uploadUrl);
        if (u.protocol !== 'https:' || !u.hostname.endsWith('.amazonaws.com'))
          throw Error('Untrusted storage endpoint');
        const form = new FormData();
        for (const [k, v] of Object.entries(cmd.session.formFields)) form.append(k, v);
        form.append('file', file);
        setStage('Uploading file…');
        const r = await fetch(u, {
          method: 'POST',
          body: form,
          credentials: 'omit',
          signal: AbortSignal.timeout(120000),
          redirect: 'error',
        });
        if (!r.ok) throw Error('Storage upload failed');
        cmd.started = true;
      }
      if (['PENDING', 'UPLOADED'].includes(cmd.session.state)) {
        setStage('Validating and scanning file…');
        cmd.session = await readResponse(
          p.request,
          'Upload',
          '/upload-sessions/' + cmd.session.id + '/validate',
          {
            method: 'POST',
            headers: {
              'Idempotency-Key': cmd.validate,
              'If-Match': '"' + cmd.session.version + '"',
            },
            signal: AbortSignal.timeout(180000),
          },
        );
      }
      if (!cmd.session) throw Error('Upload validation not confirmed');
      if (cmd.session.state === 'EXPIRED' || cmd.session.state === 'FAILED')
        throw Error('Upload session expired or rejected. Start a new upload.');
      if (!['VALIDATED', 'COMMITTED'].includes(cmd.session.state))
        throw Error('Upload validation not confirmed');
      setStage('Saving document…');
      const d = await readResponse(p.request, 'Document', '/groups/' + p.group.id + '/documents', {
        method: 'POST',
        headers: { 'Idempotency-Key': cmd.commit },
        body: JSON.stringify({ ...cmd.commitBody, uploadId: cmd.session.id }),
      });
      flight.current = null;
      if (mounted.current) {
        setStage('Document saved.');
        setFile(null);
        setTitle('');
        setSummary('');
        setAck(false);
        p.onCommitted(d);
      }
    } catch (e) {
      if (mounted.current) {
        setStage('Not confirmed. Retry the same upload or start over after checking the vault.');
        p.onError(err(e));
      }
    } finally {
      if (mounted.current) setBusy(false);
      p.setTransferBusy?.(false);
    }
  }
  if (configured === null) return <p role="status">Checking vault configuration…</p>;
  if (!configured)
    return (
      <p className="muted">
        File uploads require a configured private S3 bucket and ClamAV. Vault is disabled in this
        environment.
      </p>
    );
  return (
    <form className="group-form care-form" onSubmit={safeHandler(p.onError, submit)}>
      <p className="muted">{copy.vaultFormats}</p>
      {!virusScanning && (
        <p className="muted" role="note">
          {copy.vaultUnscanned}
        </p>
      )}
      <fieldset disabled={busy || p.disabled || fixed}>
        <label>
          File
          <input
            type="file"
            required
            accept={mime.join(',')}
            onChange={(e) => setFile(e.target.files?.[0] || null)}
          />
        </label>
        <label>
          Title
          <input
            required
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label>
          Category
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            {cats.map((c) => (
              <option key={c} value={c}>
                {label(c)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Document date
          <input
            type="date"
            max={today(p.group.timezone)}
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        {!p.task && (
          <label>
            Linked handover{caregiver ? ' (required)' : ''}
            <select required={caregiver} value={taskId} onChange={(e) => setTaskId(e.target.value)}>
              <option value="">No handover</option>
              {tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Optional summary
          <textarea
            rows={3}
            maxLength={2000}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
          />
        </label>
        {summary.trim() && (
          <label>
            Summary source
            <select value={provenance} onChange={(e) => setProvenance(e.target.value)}>
              <option value="USER_ENTERED">User entered</option>
              <option value="CLINICIAN_PROVIDED">Clinician provided</option>
            </select>
          </label>
        )}
        {manager && (
          <label className="inline-check">
            <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
            Share with caregivers
          </label>
        )}
        <label className="inline-check">
          <input
            type="checkbox"
            checked={ack}
            required
            onChange={(e) => setAck(e.target.checked)}
          />
          {copy.vaultConfirm}
        </label>
      </fieldset>
      <div className="actions">
        <button className="primary" disabled={busy || p.disabled || !file || !ack}>
          {fixed ? 'Retry same upload' : 'Upload document'}
        </button>
        {fixed && (
          <button
            type="button"
            disabled={busy || p.disabled}
            onClick={() => {
              if (
                window.confirm(
                  'Check the vault for a saved document before starting over. Discard this unconfirmed upload workflow?',
                )
              ) {
                flight.current = null;
                setStage('');
              }
            }}
          >
            Start over
          </button>
        )}
      </div>
      {stage && <p role="status">{stage}</p>}
    </form>
  );
}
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
};
export function Vault(p: VaultProps) {
  const [items, setItems] = useState<Document[]>([]),
    [cursor, setCursor] = useState<string | null>(null),
    [archived, setArchived] = useState(false),
    [category, setCategory] = useState(''),
    [query, setQuery] = useState(''),
    [search, setSearch] = useState(''),
    [sort, setSort] = useState<DateSort>('newest'),
    [loading, setLoading] = useState(true),
    [adding, setAdding] = useState(false),
    [receipt, setReceipt] = useState<Document | null>(null),
    [preview, setPreview] = useState<string | null>(null),
    [transfer, setTransfer] = useState(false);
  const seq = useRef(0),
    base = '/groups/' + p.group.id + '/documents',
    manager = ['PRIMARY_ADMIN', 'FAMILY_MEMBER'].includes(p.group.role);
  async function load(more = false) {
    const n = ++seq.current;
    setPreview(null);
    setLoading(true);
    try {
      const q = new URLSearchParams({
        limit: '30',
        archived: String(archived),
        ...(category ? { category } : {}),
        ...(search ? { q: search } : {}),
        ...(sort === 'newest' ? {} : { sort }),
        ...(more && cursor ? { cursor } : {}),
      });
      const r = await readResponse(p.request, 'DocumentPage', base + '?' + q.toString());
      if (n !== seq.current) return;
      setItems((old) => (more ? [...old, ...r.items] : r.items));
      setCursor(r.nextCursor);
    } catch (e) {
      if (n === seq.current) {
        setItems([]);
        p.onError(err(e));
      }
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }
  const loadLatest = useLatestCallback(load);
  useEffect(() => {
    const sequence = seq;
    setItems([]);
    setCursor(null);
    setPreview(null);
    void loadLatest();
    return () => {
      sequence.current++;
    };
  }, [p.group.id, archived, category, search, sort, p.stamp, loadLatest]);
  async function action(d: Document, suffix: string, method: string, body?: RequestBody) {
    if (
      await p.submit({
        path: '/documents/' + d.id + suffix,
        method,
        body,
        version: d.version,
        key: crypto.randomUUID(),
        group: p.group.id,
      })
    )
      await load();
  }
  const disabled = p.disabled || transfer;
  return (
    <div className="stack">
      <article className="card">
        <div className="section-head">
          <div>
            <h2>Document vault</h2>
            <p className="muted">
              Private care records · Access controlled by your role and sharing settings.
            </p>
          </div>
          <button className="primary" disabled={disabled} onClick={() => setAdding(!adding)}>
            {adding ? 'Close upload' : 'Upload document'}
          </button>
        </div>
        {adding && (
          <VaultUpload
            {...p}
            setTransferBusy={(b) => {
              setTransfer(b);
              p.setTransferBusy?.(b);
            }}
            onCommitted={(d) => {
              setReceipt(d);
              setAdding(false);
              void load();
            }}
          />
        )}
        {receipt && (
          <div className="record-outcome">
            <strong>Upload confirmed</strong>
            <p>{receipt.title}</p>
            {receipt.linkedTaskId && (
              <p>
                Evidence receipt ID: <code>{receipt.id}</code>. Use this ID in the linked handover
                completion form.
              </p>
            )}
            {p.group.role === 'CAREGIVER' && !receipt.sharedWithCaregivers && (
              <p>Private evidence is not available for browsing or download.</p>
            )}
            <button onClick={() => setReceipt(null)}>Dismiss</button>
          </div>
        )}
        <div className="vault-filters">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSearch(query.trim());
            }}
          >
            <label>
              Search title
              <input value={query} maxLength={100} onChange={(e) => setQuery(e.target.value)} />
            </label>
            <button disabled={disabled}>Search</button>
          </form>
          <label>
            Sort by
            <select value={sort} onChange={(e) => setSort(parseDateSort(e.target.value))}>
              <option value="newest">{dateSortLabels.newest}</option>
              <option value="oldest">{dateSortLabels.oldest}</option>
            </select>
          </label>
          <label>
            Category
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">All categories</option>
              {cats.map((c) => (
                <option key={c} value={c}>
                  {label(c)}
                </option>
              ))}
            </select>
          </label>
          {manager && (
            <label className="inline-check">
              <input
                type="checkbox"
                checked={archived}
                onChange={(e) => setArchived(e.target.checked)}
              />
              Archived records
            </label>
          )}
        </div>
      </article>
      {items.map((d) => {
        const manage =
          p.group.role === 'PRIMARY_ADMIN' ||
          (p.group.role === 'FAMILY_MEMBER' && d.uploadedBy === p.me);
        return (
          <article className="card" key={d.id}>
            <div className="section-head">
              <h3>{d.title}</h3>
              <span className="status">
                {d.isArchived
                  ? 'Archived'
                  : d.sharedWithCaregivers
                    ? 'Shared with caregivers'
                    : 'Private to family and recipient'}
              </span>
            </div>
            <p>
              {label(d.category)} · {d.documentDate} · {(d.sizeBytes / 1024).toFixed(1)} KB
            </p>
            <p className="muted">
              Uploaded by {p.members.find((m) => m.userId === d.uploadedBy)?.name || 'Member'} ·{' '}
              {p.fmt(d.createdAt)}
            </p>
            {d.summary && (
              <div className="record-outcome">
                <small>{label(d.summaryProvenance)}</small>
                <p>{d.summary}</p>
              </div>
            )}
            {preview === d.id && !d.isArchived && !disabled && (
              <DocumentPreview
                key={d.id + ':' + d.version}
                document={d}
                request={p.request}
                close={() => setPreview(null)}
              />
            )}
            <div className="actions">
              {!d.isArchived && previewMime(d.mimeType) && (
                <button
                  type="button"
                  disabled={disabled || loading}
                  onClick={() => setPreview(preview === d.id ? null : d.id)}
                >
                  {preview === d.id ? 'Hide preview' : 'Preview image'}
                </button>
              )}
              {!d.isArchived && (
                <button
                  disabled={disabled}
                  onClick={safeHandler(p.onError, async () => {
                    try {
                      await downloadDocument(p.request, d);
                    } catch (e) {
                      p.onError(err(e));
                    }
                  })}
                >
                  Download
                </button>
              )}
              {manage && !d.isArchived && (
                <>
                  <button
                    disabled={disabled}
                    onClick={safeHandler(p.onError, () =>
                      action(d, '/sharing', 'PATCH', {
                        sharedWithCaregivers: !d.sharedWithCaregivers,
                      }),
                    )}
                  >
                    {d.sharedWithCaregivers ? 'Stop caregiver sharing' : 'Share with caregivers'}
                  </button>
                  <button
                    className="danger-outline"
                    disabled={disabled}
                    onClick={() => {
                      if (
                        window.confirm('Archive this document? Access will be removed immediately.')
                      )
                        void action(d, '', 'DELETE');
                    }}
                  >
                    Archive
                  </button>
                </>
              )}
              {manage && d.isArchived && (
                <button
                  disabled={disabled}
                  onClick={safeHandler(p.onError, () => action(d, '/restore', 'POST'))}
                >
                  Restore
                </button>
              )}
            </div>
            {d.isArchived && d.purgeAfter && (
              <p className="muted">Restore deadline: {p.fmt(d.purgeAfter)}</p>
            )}
          </article>
        );
      })}
      {!items.length && (
        <article className="card">
          {loading
            ? 'Loading authorized documents…'
            : 'No authorized documents match your filters.'}
        </article>
      )}
      <div className="actions">
        {cursor && (
          <button disabled={disabled || loading} onClick={safeHandler(p.onError, () => load(true))}>
            Load more
          </button>
        )}
        <button disabled={disabled || loading} onClick={safeHandler(p.onError, () => load())}>
          Refresh
        </button>
      </div>
    </div>
  );
}
