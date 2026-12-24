import { safeHandler } from './safe-handler';
import { useWording } from './app-mode-store';
import React, { useEffect, useRef, useState } from 'react';
import { VaultUpload, downloadDocument } from './Vault';
import { DocumentPreview } from './DocumentPreview';
import { previewMime } from './preview-rules.mts';
import type {
  Document,
  Group,
  Member,
  Notification,
  Task,
  TaskNote,
  Medication,
  Dose,
  Timeline,
} from './api-types';
import {
  human,
  pageReader,
  readResponse,
  type ApiRequest,
  type RequestBody,
  type Page,
} from './api-response';
import { useLatestCallback } from './use-latest-callback';
import {
  entryForDose,
  overlayLabel,
  reviewReason,
  type DoseAck,
  type QueuedDose,
} from './dose-queue-rules.mts';
import { ListControls } from './ListControls';
import { DateTime12 } from './DateTime12';
import { formatClock, parseClock } from './time-12h.mts';
import {
  noteSeverityLabels,
  noteSeverityOrder,
  noteSummaryText,
  statusTone,
  type NoteSeverity,
} from './handover-display.mts';
import { emptyFilters, withDayRange, withListQuery, type ListFilters } from './list-query.mts';
import {
  groupNotifications,
  notificationInitial,
  notificationTarget,
  notificationText,
  timeAgo,
  type NotificationTarget,
} from './notification-text.mts';
import { loadDraft, pendingChanges, saveDraft, toggleDraft } from './checklist-drafts.mts';
import {
  defaultTaskFilters,
  filtersActive,
  parseTaskSort,
  taskListQuery,
  taskSortLabels,
  type TaskListFilters,
} from './task-list-query.mts';
export type CareCommand = {
  path: string;
  method: string;
  body?: RequestBody;
  version?: number;
  key: string;
  group: string;
};
type Props = {
  group: Group;
  members: Member[];
  me: string;
  stamp: string;
  disabled: boolean;
  request: ApiRequest;
  submit: (c: CareCommand) => Promise<boolean>;
  onError: (s: string) => void;
  fmt: (v: unknown) => string;
  setTransferBusy?: (b: boolean) => void;
  /** Offline dose actions waiting to sync (Medications only). */
  queue?: QueuedDose[];
  /** Opens Sync to review queued actions. */
  onReview?: () => void;
};
const title = human;
/**
 * The questions asked before recording a dose, online or offline. Null when the user cancels or
 * leaves a required reason empty.
 */
export function askDoseAck(d: Dose, next: 'TAKEN' | 'SKIPPED', me: string): DoseAck | null {
  if (
    !window.confirm(
      'Record only an action that already happened. This does not confirm whether another person administered a dose.',
    )
  )
    return null;
  const b: DoseAck = { status: next, actedAt: new Date().toISOString() };
  if (next === 'SKIPPED') {
    const x = window.prompt('Reason for skipped dose');
    if (!x?.trim()) return null;
    b.skipReason = x.trim();
  }
  if (d.status === 'MISSED') {
    const x = window.prompt('Reason for late recording');
    if (!x?.trim()) return null;
    b.lateReason = x.trim();
  }
  const claim = d.claim && new Date(d.claim.expiresAt) > new Date() ? d.claim : null;
  if (claim && claim.userId !== me) {
    if (
      !window.confirm(
        'Another member has a recorded claim. Confirm this is an action that already occurred.',
      )
    )
      return null;
    b.claimConflictAcknowledged = true;
  }
  return b;
}
/** Overlay for a dose with a queued offline action: intended status, last confirmed, review link. */
function PendingDose({ q, d, onReview }: { q: QueuedDose; d: Dose; onReview?: () => void }) {
  return (
    <div className={'pending-sync' + (q.state === 'NEEDS_REVIEW' ? ' needs-review' : '')}>
      <p className="status" role="status">
        {overlayLabel(q)}
      </p>
      <p>
        Last confirmed: {title(d.status)}
        {q.state === 'NEEDS_REVIEW' ? ' · ' + reviewReason(q.reason) : ''}
      </p>
      {onReview && (
        <button type="button" className="link-button" onClick={onReview}>
          Review in Sync
        </button>
      )}
    </div>
  );
}
const manager = (p: Props) => ['PRIMARY_ADMIN', 'FAMILY_MEMBER'].includes(p.group.role);
const active = (t: Task) => !['COMPLETED', 'CANCELLED'].includes(t.executionStatus);
const run = (p: Props, path: string, method: string, body?: RequestBody, version?: number) =>
  p.submit({ path, method, body, version, key: crypto.randomUUID(), group: p.group.id });
/**
 * A paged list. A live list reloads whenever a new snapshot arrives (`p.stamp`); a list that is
 * not live loads once per path and then only when Refresh is pressed.
 */
function usePage<T>(p: Props, path: string, parse: (raw: unknown) => Page<T>, live = true) {
  const [items, setItems] = useState<T[]>([]),
    [cursor, setCursor] = useState<string | null>(null),
    [loading, setLoading] = useState(true);
  const seq = useRef(0),
    lastPath = useRef('');
  async function load(more = false) {
    const n = ++seq.current;
    setLoading(true);
    try {
      const x = parse(
        await p.request(
          path +
            (path.includes('?') ? '&' : '?') +
            'limit=30' +
            (more && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''),
        ),
      );
      if (n !== seq.current) return;
      setItems((old) => (more ? [...old, ...x.items] : x.items));
      setCursor(x.nextCursor);
    } catch (e) {
      if (n === seq.current) {
        setItems([]);
        setCursor(null);
        p.onError(e instanceof Error ? title(e.message) : 'Unable to load records');
      }
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }
  const loadLatest = useLatestCallback(load),
    stamp = live ? p.stamp : '';
  useEffect(() => {
    const sequence = seq;
    if (lastPath.current !== path) {
      setItems([]);
      setCursor(null);
      lastPath.current = path;
    }
    void loadLatest();
    return () => {
      sequence.current++;
    };
  }, [path, stamp, loadLatest]);
  return { items, cursor, loading, load, onError: p.onError };
}
function PageMore({
  data,
  disabled,
}: {
  data: {
    cursor: string | null;
    loading: boolean;
    load: (more?: boolean) => Promise<void>;
    onError: (message: string) => void;
  };
  disabled: boolean;
}) {
  return (
    <div className="actions">
      {data.cursor && (
        <button
          type="button"
          disabled={disabled || data.loading}
          onClick={safeHandler(data.onError, () => data.load(true))}
        >
          Load more
        </button>
      )}
      <button
        type="button"
        disabled={disabled || data.loading}
        onClick={safeHandler(data.onError, () => data.load())}
      >
        {data.loading ? 'Loading…' : 'Refresh'}
      </button>
    </div>
  );
}
function dateInput(v: unknown) {
  if (!(typeof v === 'string' || typeof v === 'number' || v instanceof Date) || !v) return '';
  const d = new Date(v);
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
const instant = (v: string) => new Date(v).toISOString();
function TaskForm({ p, task, done }: { p: Props; task?: Task; done: () => void }) {
  const copy = useWording();
  const [kind, setKind] = useState<string>(task?.type || 'APPOINTMENT'),
    [name, setName] = useState(task?.title || ''),
    [desc, setDesc] = useState(task?.description || ''),
    [when, setWhen] = useState(dateInput(task?.scheduledAt)),
    [facility, setFacility] = useState(task?.location?.facilityName || ''),
    [doctor, setDoctor] = useState(task?.location?.doctorName || ''),
    [address, setAddress] = useState(task?.location?.address || ''),
    [map, setMap] = useState(task?.location?.mapUrl || ''),
    [who, setWho] = useState(''),
    [check, setCheck] = useState(''),
    [docs, setDocs] = useState(task?.requiresDocumentUpload === true),
    [prereq, setPrereq] = useState<string[]>(task?.prerequisiteDocIds || []);
  const documentList = usePage(
    p,
    '/groups/' + p.group.id + '/documents',
    pageReader('DocumentPage'),
    // Background sync must not reload the picker (and flash "Loading") while the form is open.
    false,
  );
  const prereqChoices = [
    ...new Map(
      [
        ...prereq.map((id) => ({ id, title: 'Previously linked document' })),
        ...documentList.items,
      ].map((d) => [d.id, d]),
    ).values(),
  ];
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (p.disabled) return;
    if (!when) {
      p.onError('Choose the scheduled date.');
      return;
    }
    const lines = check
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean);
    if (lines.length > 100 || lines.some((x) => x.length > 200)) {
      p.onError('Checklist allows 100 items, 200 characters each.');
      return;
    }
    const b: RequestBody = {
      type: kind,
      title: name,
      scheduledAt: instant(when),
      requiresDocumentUpload: docs,
      ...(desc.trim() ? { description: desc.trim() } : {}),
      ...(facility.trim()
        ? {
            location: {
              facilityName: facility.trim(),
              ...(doctor.trim() ? { doctorName: doctor.trim() } : {}),
              ...(address.trim() ? { address: address.trim() } : {}),
              ...(map.trim() ? { mapUrl: map.trim() } : {}),
            },
          }
        : {}),
    };
    if (!task) {
      b.assigneeId = who || null;
      b.checklist = lines.map((label) => ({ label }));
      b.prerequisiteDocIds = prereq;
    }
    if (task && JSON.stringify(prereq) !== JSON.stringify(task.prerequisiteDocIds || []))
      b.prerequisiteDocIds = prereq;
    if (
      await run(
        p,
        task ? '/tasks/' + task.id : '/groups/' + p.group.id + '/tasks',
        task ? 'PATCH' : 'POST',
        b,
        task?.version,
      )
    )
      done();
  }
  return (
    <form className="group-form care-form" onSubmit={safeHandler(p.onError, save)}>
      <label>
        Type
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="APPOINTMENT">Appointment</option>
          <option value="ERRAND">Errand</option>
          <option value="LAB_TEST">Lab test</option>
        </select>
      </label>
      <label>
        Title
        <input required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Description
        <textarea
          rows={3}
          maxLength={2000}
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
        />
      </label>
      <DateTime12
        label="Scheduled time (your device timezone)"
        required
        value={when}
        onChange={setWhen}
      />
      <label>
        {copy.facility}
        <input maxLength={200} value={facility} onChange={(e) => setFacility(e.target.value)} />
      </label>
      <label>
        {copy.clinician}
        <input maxLength={200} value={doctor} onChange={(e) => setDoctor(e.target.value)} />
      </label>
      <label>
        Address
        <input maxLength={500} value={address} onChange={(e) => setAddress(e.target.value)} />
      </label>
      <label>
        Map URL (HTTPS)
        <input type="url" maxLength={2000} value={map} onChange={(e) => setMap(e.target.value)} />
      </label>
      {!task && (
        <>
          <label>
            Assign to
            <select value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">Unassigned</option>
              {p.members
                .filter((m) => m.role !== 'CARE_RECIPIENT')
                .map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name} · {title(m.role)}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Checklist (one item per line)
            <textarea rows={4} value={check} onChange={(e) => setCheck(e.target.value)} />
          </label>
        </>
      )}
      <label className="inline-check">
        <input type="checkbox" checked={docs} onChange={(e) => setDocs(e.target.checked)} />
        Document evidence required (or a recorded reason)
      </label>
      <fieldset className="doc-picker">
        <legend>Prerequisite documents</legend>
        {prereqChoices.length ? (
          prereqChoices.map((d) => (
            <label className="inline-check" key={d.id}>
              <input
                type="checkbox"
                checked={prereq.includes(d.id)}
                onChange={(e) =>
                  setPrereq((x) => (e.target.checked ? [...x, d.id] : x.filter((y) => y !== d.id)))
                }
              />
              {d.title}
            </label>
          ))
        ) : (
          <p className="muted">
            {documentList.loading
              ? 'Loading vault documents…'
              : 'No vault documents yet. Upload one in the Vault tab, then link it here.'}
          </p>
        )}
      </fieldset>
      <PageMore data={documentList} disabled={p.disabled} />
      <div className="actions">
        <button className="primary" disabled={p.disabled}>
          {task ? 'Save handover' : 'Create handover'}
        </button>
        <button type="button" disabled={p.disabled} onClick={done}>
          Cancel
        </button>
      </div>
    </form>
  );
}
type LinkedDoc = { id: string; role: string; doc: Document | null };
/**
 * A handover's documents (needed before the task, and completion evidence), each named by its
 * title with Preview image and Download. Loaded only when opened, so a long handover list
 * does not fetch every document up front.
 */
function LinkedDocuments({
  p,
  disabled,
  before,
  evidence,
}: {
  p: Props;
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
          {docs.map(({ id, role, doc: d }) => (
            <li key={id}>
              <div className="linked-doc-head">
                <strong>{d ? d.title : 'Document unavailable'}</strong>
                <span className="status tone-neutral">{role}</span>
              </div>
              {d ? (
                <p className="muted">
                  {title(d.category)} · {d.documentDate} · {(d.sizeBytes / 1024).toFixed(1)} KB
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
                  {previewMime(d.mimeType) && (
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => setPreview(preview === id ? null : id)}
                    >
                      {preview === id ? 'Hide preview' : 'Preview image'}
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
          ))}
        </ul>
      )}
    </div>
  );
}

function TaskCard({ p, t }: { p: Props; t: Task }) {
  const [mode, setMode] = useState(''),
    [assignee, setAssignee] = useState(''),
    [note, setNote] = useState(''),
    [summary, setSummary] = useState(t.outcome?.summaryNote || ''),
    [docReason, setDocReason] = useState(t.outcome?.noDocumentReason || ''),
    [checkReason, setCheckReason] = useState(t.outcome?.incompleteChecklistReason || ''),
    [reason, setReason] = useState(''),
    [severity, setSeverity] = useState<NoteSeverity>('LOW'),
    [notes, setNotes] = useState<TaskNote[] | null>(null),
    [notesCursor, setNotesCursor] = useState<string | null>(null),
    [notesOrder, setNotesOrder] = useState<ListFilters>(emptyFilters),
    // Evidence can only come from vault uploads (or the existing outcome), never typed IDs.
    [evidence, setEvidence] = useState<{ id: string; title: string }[]>(() =>
      (t.outcome?.uploadedDocIds || []).map((id) => ({ id, title: 'Previously linked document' })),
    ),
    [uploading, setUploading] = useState(false),
    [draft, setDraft] = useState(() => loadDraft(p.me, p.group.id, t)),
    [savedVersion, setSavedVersion] = useState<number | null>(null),
    // Version this card showed when its last action was confirmed. Until the refreshed task
    // arrives (or 20 s pass), the card's actions wait instead of sending a stale version; the
    // rest of the screen stays usable.
    [staleVersion, setStaleVersion] = useState<number | null>(null);
  useEffect(() => {
    if (staleVersion === null) return undefined;
    if (t.version !== staleVersion) {
      setStaleVersion(null);
      return undefined;
    }
    const timer = window.setTimeout(() => setStaleVersion(null), 20000);
    return () => clearTimeout(timer);
  }, [t.version, staleVersion]);
  const disabled = p.disabled || staleVersion !== null;
  // After a save, keep showing the saved ticks until the refreshed task arrives.
  useEffect(() => {
    if (savedVersion !== null && t.version !== savedVersion) {
      setDraft(undefined);
      setSavedVersion(null);
    }
  }, [t.version, savedVersion]);
  const noteSummary = t.noteSummary ?? {
      total: 0,
      LOW: 0,
      MEDIUM: 0,
      HIGH: 0,
      CRITICAL: 0,
      UNRATED: 0,
    },
    path = '/tasks/' + t.id,
    own = t.assigneeId === p.me && p.group.role !== 'CARE_RECIPIENT',
    writable = own && active(t) && t.assignmentStatus === 'ACCEPTED',
    incomplete = t.checklist.some((i) => !i.isDone),
    changes = savedVersion === null ? pendingChanges(t, draft) : [],
    ticked = (i: { id: string; isDone: boolean }) =>
      draft && draft.assignmentVersion === t.assignmentVersion && Object.hasOwn(draft.items, i.id)
        ? draft.items[i.id]
        : i.isDone;
  async function saveChecklist() {
    if (!changes.length) return;
    const version = t.version;
    if (
      await run(
        p,
        path + '/checklist',
        'PATCH',
        {
          assignmentVersion: t.assignmentVersion,
          items: changes,
          clientOccurredAt: new Date().toISOString(),
        },
        version,
      )
    ) {
      saveDraft(p.me, p.group.id, t, undefined);
      setSavedVersion(version);
    }
  }
  function discardChecklist() {
    saveDraft(p.me, p.group.id, t, undefined);
    setDraft(undefined);
  }
  async function action(suffix: string, method: string, b: RequestBody) {
    const version = t.version;
    if (await run(p, path + suffix, method, b, version)) {
      setStaleVersion(version);
      setMode('');
      setNote('');
      setReason('');
      setSeverity('LOW');
      // An open notes list shows the note just added.
      if (suffix === '/notes' && notes) await loadNotes();
    }
  }
  async function loadNotes(more = false, order: ListFilters = notesOrder) {
    try {
      const r = await readResponse(
        p.request,
        'TaskNotePage',
        withListQuery(path + '/notes?limit=30', order) +
          (more && notesCursor ? '&cursor=' + encodeURIComponent(notesCursor) : ''),
      );
      setNotes((xs) => (more ? [...(xs || []), ...r.items] : r.items));
      setNotesCursor(r.nextCursor);
    } catch (e) {
      setNotes(null);
      p.onError(e instanceof Error ? title(e.message) : 'Unable to load notes');
    }
  }
  return (
    <article className="card handover-card">
      {staleVersion !== null && (
        <p className="muted" role="status">
          Saved. Updating this handover…
        </p>
      )}
      <div className="section-head">
        <h2>{t.title}</h2>
        <span className={'status tone-' + statusTone(t.executionStatus)}>
          {title(t.executionStatus)}
        </span>
      </div>
      <p>
        {title(t.type)} · {p.fmt(t.scheduledAt)} ·{' '}
        <span className={'status tone-' + statusTone(t.assignmentStatus)}>
          {title(t.assignmentStatus)}
        </span>
      </p>
      {t.isOverdue && <p className="error">Overdue · not completed</p>}
      {t.description && <p>{t.description}</p>}
      <p className="muted">
        Assigned to: {p.members.find((m) => m.userId === t.assigneeId)?.name || 'Unassigned'}
      </p>
      {t.reassignReason && <p className="muted">Reassigned because: {t.reassignReason}</p>}
      {noteSummary.total > 0 && (
        <p className="note-summary" aria-label={noteSummaryText(noteSummary)}>
          <span className="note-count">
            {noteSummary.total === 1 ? '1 note' : noteSummary.total + ' notes'}
          </span>
          {noteSeverityOrder
            .filter((k) => noteSummary[k] > 0)
            .map((k) => (
              <span key={k} className={'severity severity-' + k.toLowerCase()}>
                {noteSummary[k]} {noteSeverityLabels[k]}
              </span>
            ))}
        </p>
      )}
      {t.location && (
        <p>
          {[t.location.facilityName, t.location.doctorName, t.location.address]
            .filter(Boolean)
            .join(' · ')}
          {t.location.mapUrl && /^https:\/\//i.test(t.location.mapUrl) && (
            <>
              {' '}
              ·{' '}
              <a href={t.location.mapUrl} target="_blank" rel="noreferrer">
                Map
              </a>
            </>
          )}
        </p>
      )}
      {t.checklist.length > 0 && (
        <div>
          <h3>Checklist</h3>
          {t.checklist.map((i) => (
            <label
              className={changes.some((c) => c.id === i.id) ? 'check pending-change' : 'check'}
              key={i.id}
            >
              <input
                type="checkbox"
                checked={ticked(i)}
                disabled={disabled || !writable || savedVersion !== null}
                onChange={(e) => setDraft(toggleDraft(p.me, p.group.id, t, i.id, e.target.checked))}
              />
              {i.label}
            </label>
          ))}
          {writable && changes.length > 0 && (
            <div className="checklist-savebar">
              <span className="pending-count" role="status">
                {changes.length === 1 ? '1 unsaved change' : changes.length + ' unsaved changes'}
              </span>
              <div className="actions">
                <button disabled={disabled} onClick={discardChecklist}>
                  Discard changes
                </button>
                <button
                  className="primary"
                  disabled={disabled}
                  onClick={safeHandler(p.onError, saveChecklist)}
                >
                  Save checklist
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {t.outcome && (
        <div className="record-outcome">
          <h3>Outcome · revision {t.outcome.revision}</h3>
          <p>{t.outcome.summaryNote}</p>
          {t.outcome.noDocumentReason && <p>Evidence reason: {t.outcome.noDocumentReason}</p>}
          {t.outcome.incompleteChecklistReason && (
            <p>Incomplete checklist: {t.outcome.incompleteChecklistReason}</p>
          )}
        </div>
      )}
      <div className="actions">
        {manager(p) && active(t) && (
          <>
            <button disabled={disabled} onClick={() => setMode('edit')}>
              Edit
            </button>
            <button disabled={disabled} onClick={() => setMode('assign')}>
              {t.assigneeId ? 'Reassign' : 'Assign'}
            </button>
          </>
        )}
        {own && active(t) && t.assignmentStatus === 'PENDING_ACCEPTANCE' && (
          <>
            <button
              className="primary"
              disabled={disabled}
              onClick={safeHandler(p.onError, () =>
                action('/respond', 'POST', {
                  assignmentVersion: t.assignmentVersion,
                  action: 'ACCEPT',
                }),
              )}
            >
              Accept
            </button>
          </>
        )}
        {own && active(t) && ['PENDING_ACCEPTANCE', 'ACCEPTED'].includes(t.assignmentStatus) && (
          <button disabled={disabled} onClick={() => setMode('decline')}>
            Decline
          </button>
        )}
        {writable && (
          <>
            <button disabled={disabled} onClick={() => setMode('note')}>
              Add note
            </button>
            <button
              className="primary"
              disabled={disabled || changes.length > 0}
              title={changes.length > 0 ? 'Save or discard checklist changes first' : undefined}
              onClick={() => setMode('complete')}
            >
              Complete
            </button>
          </>
        )}
        {active(t) &&
          (p.group.role === 'PRIMARY_ADMIN' ||
            (p.group.role === 'FAMILY_MEMBER' && t.createdBy === p.me)) && (
            <button
              className="danger-outline"
              disabled={disabled}
              onClick={() => setMode('cancel')}
            >
              Cancel task
            </button>
          )}
        {p.group.role === 'PRIMARY_ADMIN' && t.executionStatus === 'COMPLETED' && (
          <button disabled={disabled} onClick={() => setMode('correct')}>
            Correct outcome
          </button>
        )}
        <button
          disabled={disabled}
          onClick={safeHandler(p.onError, () => (notes ? setNotes(null) : loadNotes()))}
        >
          {notes
            ? 'Hide notes'
            : noteSummary.total
              ? 'View notes (' + noteSummary.total + ')'
              : 'View notes'}
        </button>
      </div>
      <LinkedDocuments
        p={p}
        disabled={disabled}
        before={t.prerequisiteDocIds || []}
        evidence={t.outcome?.uploadedDocIds || []}
      />
      {writable && mode === 'complete' && (
        <>
          <button disabled={disabled} onClick={() => setUploading(!uploading)}>
            {uploading ? 'Close evidence upload' : 'Upload completion evidence'}
          </button>
          {uploading && (
            <VaultUpload
              {...p}
              task={t}
              onCommitted={(d) => {
                setEvidence((x) =>
                  x.some((e) => e.id === d.id) ? x : [...x, { id: d.id, title: d.title }],
                );
                setUploading(false);
              }}
            />
          )}
        </>
      )}
      {mode === 'edit' && <TaskForm p={p} task={t} done={() => setMode('')} />}
      {mode === 'assign' && (
        <form
          className="group-form care-form"
          onSubmit={(e) => {
            e.preventDefault();
            void action('/assign', 'PATCH', {
              assigneeId: assignee,
              ...(t.assigneeId ? { reason: reason.trim() } : {}),
            });
          }}
        >
          <label>
            Assignee
            <select required value={assignee} onChange={(e) => setAssignee(e.target.value)}>
              <option value="">Select a member</option>
              {p.members
                // The current assignee already holds it: reassigning to them is not a change.
                .filter((m) => m.role !== 'CARE_RECIPIENT' && m.userId !== t.assigneeId)
                .map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name}
                  </option>
                ))}
            </select>
          </label>
          {t.assigneeId && (
            <label>
              Reason for reassigning
              <textarea
                required
                maxLength={500}
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          )}
          <button className="primary" disabled={disabled}>
            {t.assigneeId ? 'Confirm reassignment' : 'Confirm assignment'}
          </button>
        </form>
      )}
      {['decline', 'cancel', 'note'].includes(mode) && (
        <form
          className="group-form care-form"
          onSubmit={(e) => {
            e.preventDefault();
            void action(
              mode === 'decline' ? '/respond' : mode === 'cancel' ? '/cancel' : '/notes',
              'POST',
              mode === 'decline'
                ? { assignmentVersion: t.assignmentVersion, action: 'DECLINE', declineReason: note }
                : mode === 'cancel'
                  ? { reason: note }
                  : {
                      assignmentVersion: t.assignmentVersion,
                      text: note,
                      severity,
                      clientOccurredAt: new Date().toISOString(),
                    },
            );
          }}
        >
          {mode === 'note' && (
            <label>
              Severity
              <select
                value={severity}
                onChange={(e) => {
                  const v = noteSeverityOrder.find((k) => k === e.target.value);
                  if (v) setSeverity(v);
                }}
              >
                {[...noteSeverityOrder].reverse().map((k) => (
                  <option key={k} value={k}>
                    {noteSeverityLabels[k]}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            {mode === 'note' ? 'Note' : 'Reason'}
            <textarea
              required
              maxLength={mode === 'note' ? 2000 : 500}
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <button className="primary" disabled={disabled}>
            Confirm {mode}
          </button>
        </form>
      )}
      {['complete', 'correct'].includes(mode) && (
        <form
          className="group-form care-form"
          onSubmit={(e) => {
            e.preventDefault();
            void action('/' + mode, 'POST', {
              assignmentVersion: t.assignmentVersion,
              summaryNote: summary,
              uploadedDocIds: evidence.map((e) => e.id),
              ...(docReason.trim() && !evidence.length ? { noDocumentReason: docReason } : {}),
              ...(incomplete ? { incompleteChecklistReason: checkReason } : {}),
              ...(mode === 'correct' ? { reason } : {}),
            });
          }}
        >
          <label>
            Outcome summary
            <textarea
              required
              minLength={8}
              maxLength={2000}
              rows={4}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
            />
          </label>
          <div>
            <strong>Evidence documents</strong>
            {evidence.length ? (
              <ul className="evidence-list">
                {evidence.map((e) => (
                  <li key={e.id}>
                    {e.title}{' '}
                    <button
                      type="button"
                      disabled={disabled}
                      aria-label={'Remove ' + e.title}
                      onClick={() => setEvidence((x) => x.filter((y) => y.id !== e.id))}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">
                {mode === 'complete'
                  ? 'None attached. Use Upload completion evidence to add a document.'
                  : 'None attached.'}
              </p>
            )}
          </div>
          {t.requiresDocumentUpload && !evidence.length && (
            <label>
              Reason no document was provided
              <textarea
                required
                minLength={10}
                maxLength={500}
                value={docReason}
                onChange={(e) => setDocReason(e.target.value)}
              />
            </label>
          )}
          {incomplete && (
            <label>
              Reason for incomplete checklist
              <textarea
                required
                minLength={10}
                maxLength={500}
                value={checkReason}
                onChange={(e) => setCheckReason(e.target.value)}
              />
            </label>
          )}
          {mode === 'correct' && (
            <label>
              Correction reason
              <input
                required
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          )}
          <button className="primary" disabled={disabled}>
            Confirm {mode === 'complete' ? 'completion' : 'correction'}
          </button>
        </form>
      )}
      {mode && mode !== 'edit' && (
        <button type="button" disabled={disabled} onClick={() => setMode('')}>
          Close form
        </button>
      )}
      {notes && (
        <section className="care-form">
          <h3>Task notes</h3>
          <ListControls
            label="Sort task notes"
            value={notesOrder}
            onChange={(next) => {
              setNotesOrder(next);
              void loadNotes(false, next);
            }}
          />
          {notes.length ? (
            notes.map((n) => (
              <div key={n.id} className="task-note">
                {n.severity && (
                  <span className={'severity severity-' + n.severity.toLowerCase()}>
                    {noteSeverityLabels[n.severity]}
                  </span>
                )}
                <p>{n.text}</p>
                <small>
                  {p.members.find((m) => m.userId === n.authorId)?.name || 'Member'} ·{' '}
                  {p.fmt(n.occurredAt)}
                </small>
              </div>
            ))
          ) : (
            <p>No notes.</p>
          )}
          {notesCursor && (
            <button disabled={disabled} onClick={safeHandler(p.onError, () => loadNotes(true))}>
              Load more notes
            </button>
          )}
        </section>
      )}
    </article>
  );
}
/**
 * The handover a notification pointed at, shown above the list whatever the list's filters and
 * paging. It is read again whenever the records change, and closes itself with a message when
 * the handover can no longer be read.
 */
function FocusedHandover({ p, taskId, close }: { p: Props; taskId: string; close: () => void }) {
  const [task, setTask] = useState<Task | null>(null);
  const closeLatest = useLatestCallback(close),
    read = useLatestCallback(() => readResponse(p.request, 'Task', '/tasks/' + taskId)),
    fail = useLatestCallback(p.onError);
  useEffect(() => {
    let active = true;
    read()
      .then((t) => {
        if (active) setTask(t);
      })
      .catch(() => {
        if (!active) return;
        fail('That handover is no longer available to you.');
        closeLatest();
      });
    return () => {
      active = false;
    };
  }, [taskId, p.stamp, read, fail, closeLatest]);
  return (
    <section className="focus-panel" aria-label="Handover opened from a notification">
      <div className="section-head">
        <h2>From your notification</h2>
        <button type="button" onClick={close}>
          Show all handovers
        </button>
      </div>
      {task ? (
        <TaskCard key={task.id + ':' + task.assignmentVersion} p={p} t={task} />
      ) : (
        <article className="card">Loading handover…</article>
      )}
    </section>
  );
}
export function Handovers(
  p: Props & {
    /** A handover to show first, opened from a notification. */
    focusTaskId?: string;
    onFocusClosed?: () => void;
  },
) {
  const [create, setCreate] = useState(false),
    [filters, setFilters] = useState<TaskListFilters>(defaultTaskFilters);
  const list = usePage(
    p,
    '/groups/' + p.group.id + '/tasks' + taskListQuery(filters),
    pageReader('TaskPage'),
  );
  const set = <K extends keyof TaskListFilters>(k: K, v: TaskListFilters[K]) =>
    setFilters((f) => ({ ...f, [k]: v }));
  const others = p.focusTaskId ? list.items.filter((t) => t.id !== p.focusTaskId) : list.items;
  return (
    <div className="stack">
      {p.focusTaskId && (
        <FocusedHandover
          key={p.focusTaskId}
          p={p}
          taskId={p.focusTaskId}
          close={() => p.onFocusClosed?.()}
        />
      )}
      <article className="card">
        <div className="section-head">
          <h2>Care handovers</h2>
          {manager(p) && (
            <button className="primary" disabled={p.disabled} onClick={() => setCreate(!create)}>
              {create ? 'Close' : 'New handover'}
            </button>
          )}
        </div>
        {create && <TaskForm p={p} done={() => setCreate(false)} />}
        <div className="list-toolbar" role="group" aria-label="Filter and sort handovers">
          <label>
            Sort by
            <select
              value={filters.sort}
              onChange={(e) => set('sort', parseTaskSort(e.target.value))}
            >
              {Object.entries(taskSortLabels).map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Status
            <select
              value={filters.executionStatus}
              onChange={(e) => set('executionStatus', e.target.value)}
            >
              <option value="">All</option>
              {['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'].map((v) => (
                <option key={v} value={v}>
                  {title(v)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Assignment
            <select
              value={filters.assignmentStatus}
              onChange={(e) => set('assignmentStatus', e.target.value)}
            >
              <option value="">All</option>
              {['UNASSIGNED', 'PENDING_ACCEPTANCE', 'ACCEPTED'].map((v) => (
                <option key={v} value={v}>
                  {title(v)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Type
            <select value={filters.type} onChange={(e) => set('type', e.target.value)}>
              <option value="">All</option>
              {['APPOINTMENT', 'ERRAND', 'LAB_TEST'].map((v) => (
                <option key={v} value={v}>
                  {title(v)}
                </option>
              ))}
            </select>
          </label>
          {p.group.role !== 'CAREGIVER' && (
            <label>
              Assignee
              <select
                value={filters.assigneeId}
                onChange={(e) => set('assigneeId', e.target.value)}
              >
                <option value="">Anyone</option>
                {p.members
                  .filter((m) => m.role !== 'CARE_RECIPIENT')
                  .map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <label className="inline-check toolbar-check">
            <input
              type="checkbox"
              checked={filters.overdueOnly}
              onChange={(e) => set('overdueOnly', e.target.checked)}
            />
            Overdue only
          </label>
          {filtersActive(filters) && (
            <button
              type="button"
              onClick={() => setFilters((f) => ({ ...defaultTaskFilters, sort: f.sort }))}
            >
              Clear filters
            </button>
          )}
        </div>
      </article>
      {others.map((t) => (
        <TaskCard key={t.id + ':' + t.assignmentVersion} p={p} t={t} />
      ))}
      {!others.length && (
        <article className="card">
          {list.loading
            ? 'Loading handovers…'
            : p.focusTaskId
              ? 'No other handovers match this filter.'
              : 'No authorized handovers match this filter.'}
        </article>
      )}
      <PageMore data={list} disabled={p.disabled} />
    </div>
  );
}
function MedForm({ p, m, done }: { p: Props; m?: Medication; done: () => void }) {
  const copy = useWording();
  const [name, setName] = useState(m?.name || ''),
    [dosage, setDosage] = useState(m?.dosage || ''),
    [instructions, setInstructions] = useState(m?.instructions || ''),
    [source, setSource] = useState(m?.source || ''),
    [frequency, setFrequency] = useState<string>(m?.frequencyType || 'FIXED_TIMES'),
    [fixed, setFixed] = useState<string>(
      (m?.frequencyType === 'FIXED_TIMES' ? m.fixedTimes : []).map(formatClock).join(', '),
    ),
    [hours, setHours] = useState(
      m?.frequencyType === 'INTERVAL_HOURS'
        ? m.intervalHours
        : m?.frequencyType === 'PRN'
          ? m.minIntervalHours
          : 1,
    ),
    [start, setStart] = useState(dateInput(m?.startAt)),
    [end, setEnd] = useState(dateInput(m?.endAt)),
    [prescription, setPrescription] = useState(m?.linkedPrescriptionDocId || '');
  const prescriptions = usePage(
    p,
    '/groups/' + p.group.id + '/documents?category=PRESCRIPTION',
    pageReader('DocumentPage'),
  );
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const typed = fixed
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
      times = typed.map(parseClock).filter((x): x is string => x !== null);
    if (
      frequency === 'FIXED_TIMES' &&
      (!times.length ||
        times.length !== typed.length ||
        times.length > 24 ||
        new Set(times).size !== times.length)
    ) {
      p.onError('Enter unique times separated by commas, such as 8:00 AM, 2:30 PM, 9 PM.');
      return;
    }
    if (!start) {
      p.onError('Choose a start date.');
      return;
    }
    const b = {
      name,
      dosage,
      instructions,
      source,
      linkedPrescriptionDocId: prescription || null,
      startAt: instant(start),
      endAt: end ? instant(end) : null,
      frequencyType: frequency,
      ...(frequency === 'FIXED_TIMES'
        ? { fixedTimes: times }
        : frequency === 'INTERVAL_HOURS'
          ? { intervalHours: Number(hours) }
          : { minIntervalHours: Number(hours) }),
    };
    if (
      await run(
        p,
        m ? '/medications/' + m.id : '/groups/' + p.group.id + '/medications',
        m ? 'PATCH' : 'POST',
        b,
        m?.version,
      )
    )
      done();
  }
  return (
    <form className="group-form care-form" onSubmit={safeHandler(p.onError, save)}>
      <p className="muted">{copy.medicationHint}</p>
      <label>
        Regimen name
        <input required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Recorded dose text
        <input
          required
          maxLength={200}
          value={dosage}
          onChange={(e) => setDosage(e.target.value)}
        />
      </label>
      <label>
        Recorded instructions
        <textarea
          required
          maxLength={2000}
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
        />
      </label>
      <label>
        Recorded source / clinician
        <input
          required
          maxLength={500}
          value={source}
          onChange={(e) => setSource(e.target.value)}
        />
      </label>
      <DateTime12 label="Start (device timezone)" required value={start} onChange={setStart} />
      <DateTime12
        label="End, optional and exclusive (leave the date empty for no end)"
        value={end}
        onChange={setEnd}
      />
      <label>
        Linked prescription
        <select value={prescription} onChange={(e) => setPrescription(e.target.value)}>
          <option value="">None</option>
          {[
            ...new Map(
              [
                ...(prescription
                  ? [{ id: prescription, title: 'Existing linked prescription' }]
                  : []),
                ...prescriptions.items,
              ].map((d) => [d.id, d]),
            ).values(),
          ].map((d) => (
            <option key={d.id} value={d.id}>
              {d.title}
            </option>
          ))}
        </select>
      </label>
      <PageMore data={prescriptions} disabled={p.disabled} />
      <label>
        Schedule type
        <select value={frequency} onChange={(e) => setFrequency(e.target.value)}>
          <option value="FIXED_TIMES">Fixed local times</option>
          <option value="INTERVAL_HOURS">Recorded interval</option>
          <option value="PRN">As needed (PRN)</option>
        </select>
      </label>
      {frequency === 'FIXED_TIMES' ? (
        <label>
          Recorded times in {p.group.timezone} (comma separated, e.g. 8:00 AM, 9 PM)
          <input required value={fixed} onChange={(e) => setFixed(e.target.value)} />
        </label>
      ) : (
        <label>
          {frequency === 'PRN'
            ? 'Recorded minimum interval for warning (hours)'
            : 'Recorded interval (hours)'}
          <input
            type="number"
            min={1}
            max={168}
            required
            value={hours}
            onChange={(e) => setHours(Number(e.target.value))}
          />
        </label>
      )}
      <div className="actions">
        <button className="primary" disabled={p.disabled}>
          {m ? 'Save revision' : 'Record regimen'}
        </button>
        <button type="button" disabled={p.disabled} onClick={done}>
          Cancel
        </button>
      </div>
    </form>
  );
}
function Regimen({ p, m }: { p: Props; m: Medication }) {
  const [edit, setEdit] = useState(false);
  async function stop() {
    const reason = window.prompt('Reason for stopping the recorded regimen (1–500 characters).');
    if (reason?.trim())
      await run(p, '/medications/' + m.id + '/stop', 'PATCH', { reason: reason.trim() }, m.version);
  }
  async function prn() {
    if (
      !window.confirm(
        'Record only a dose that has already occurred. This is not permission to administer another dose.',
      )
    )
      return;
    const warningAcknowledged = window.confirm(
      'A recorded minimum interval may apply. Acknowledge that this is only a record, not a safety determination?',
    );
    if (!warningAcknowledged) return;
    await run(
      p,
      '/medications/' + m.id + '/prn-logs',
      'POST',
      { actedAt: new Date().toISOString(), warningAcknowledged },
      m.version,
    );
  }
  return (
    <article className="card">
      <h3>{m.name}</h3>
      <p>
        {m.dosage} · {title(m.frequencyType)} · {m.isActive ? 'Active' : 'Stopped'}
      </p>
      <p>{m.instructions}</p>
      <p>
        {m.frequencyType === 'FIXED_TIMES'
          ? m.fixedTimes.map(formatClock).join(', ') + ' · ' + m.timezone
          : m.frequencyType === 'INTERVAL_HOURS'
            ? 'Recorded interval: ' + m.intervalHours + 'h'
            : 'Recorded warning interval: ' + m.minIntervalHours + 'h'}
      </p>
      <small>
        Source: {m.source} · Revision {m.scheduleVersion}
      </small>
      {m.linkedPrescriptionDocId && (
        <div>
          <button
            disabled={p.disabled}
            onClick={safeHandler(p.onError, async () => {
              try {
                const d = await readResponse(
                  p.request,
                  'Document',
                  '/documents/' + m.linkedPrescriptionDocId,
                );
                await downloadDocument(p.request, d);
              } catch (e) {
                p.onError(e instanceof Error ? title(e.message) : 'Download failed');
              }
            })}
          >
            Download prescription
          </button>
        </div>
      )}
      <div className="actions">
        {manager(p) && m.isActive && (
          <>
            <button disabled={p.disabled} onClick={() => setEdit(!edit)}>
              Edit regimen
            </button>
            <button
              className="danger-outline"
              disabled={p.disabled}
              onClick={safeHandler(p.onError, stop)}
            >
              Stop regimen
            </button>
          </>
        )}
        {m.isActive && m.frequencyType === 'PRN' && (
          <button disabled={p.disabled} onClick={safeHandler(p.onError, prn)}>
            Record PRN already taken
          </button>
        )}
      </div>
      {edit && m.isActive && <MedForm p={p} m={m} done={() => setEdit(false)} />}
    </article>
  );
}
function DoseCard({ p, d }: { p: Props; d: Dose }) {
  const [correct, setCorrect] = useState(false),
    [status, setStatus] = useState<string>(d.status),
    [reason, setReason] = useState(''),
    [skip, setSkip] = useState(d.skipReason || ''),
    [acted, setActed] = useState(dateInput(d.actedAt));
  const path = '/medication-logs/' + d.id,
    unresolved = ['SCHEDULED', 'MISSED'].includes(d.status),
    claim = d.claim && new Date(d.claim.expiresAt) > new Date() ? d.claim : null;
  // An offline action waiting to sync (or needing review) replaces every dose action here.
  const queued = entryForDose(p.queue ?? [], d.id);
  async function ack(next: 'TAKEN' | 'SKIPPED') {
    const b = askDoseAck(d, next, p.me);
    if (b) await run(p, path + '/ack', 'POST', b, d.version);
  }
  return (
    <article className="card">
      <h3>{d.medicationName}</h3>
      <p>
        {d.dosage} · {p.fmt(d.scheduledAt || d.actedAt)}
      </p>
      {queued ? (
        <PendingDose q={queued} d={d} onReview={p.onReview} />
      ) : (
        <p className="status">{title(d.status)}</p>
      )}
      {claim && (
        <p>
          Claimed by {p.members.find((m) => m.userId === claim.userId)?.name || 'Member'} until{' '}
          {p.fmt(claim.expiresAt)}
        </p>
      )}
      {d.status === 'MISSED' && (
        <p className="muted">Unconfirmed at deadline; not proof of omission.</p>
      )}
      {d.actedAt && <p>Reported time: {p.fmt(d.actedAt)}</p>}
      {d.skipReason && <p>Reason: {d.skipReason}</p>}
      {unresolved && !queued && (
        <div className="actions">
          <button
            disabled={p.disabled || !!claim}
            onClick={safeHandler(p.onError, () =>
              run(p, path + '/claim', 'POST', undefined, d.version),
            )}
          >
            Claim
          </button>
          {claim && claim.userId === p.me && (
            <button
              disabled={p.disabled}
              onClick={safeHandler(p.onError, () =>
                run(p, path + '/release', 'POST', undefined, d.version),
              )}
            >
              Release
            </button>
          )}
          <button
            className="primary"
            disabled={p.disabled}
            onClick={safeHandler(p.onError, () => ack('TAKEN'))}
          >
            Taken
          </button>
          <button disabled={p.disabled} onClick={safeHandler(p.onError, () => ack('SKIPPED'))}>
            Skipped
          </button>
        </div>
      )}
      {manager(p) && !queued && ['TAKEN', 'SKIPPED'].includes(d.status) && (
        <button disabled={p.disabled} onClick={() => setCorrect(!correct)}>
          Correct record
        </button>
      )}
      {correct && (
        <form
          className="group-form care-form"
          onSubmit={safeHandler(p.onError, async (e) => {
            e.preventDefault();
            if (
              await run(
                p,
                path + '/correct',
                'POST',
                {
                  status,
                  actedAt: instant(acted),
                  reason,
                  ...(status === 'SKIPPED' ? { skipReason: skip } : {}),
                },
                d.version,
              )
            )
              setCorrect(false);
          })}
        >
          <label>
            Corrected status
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option>TAKEN</option>
              <option>SKIPPED</option>
            </select>
          </label>
          <DateTime12 label="Actual reported time" required value={acted} onChange={setActed} />
          {status === 'SKIPPED' && (
            <label>
              Skip reason
              <input
                required
                maxLength={500}
                value={skip}
                onChange={(e) => setSkip(e.target.value)}
              />
            </label>
          )}
          <label>
            Correction reason
            <input
              required
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <button className="primary" disabled={p.disabled}>
            Save correction
          </button>
        </form>
      )}
    </article>
  );
}
function groupDay(zone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}
const doseDefaults: ListFilters = { sort: 'oldest', values: {} },
  regimenDefaults: ListFilters = { sort: 'newest', values: { isActive: 'true' } };
/** Offline dose tracker: today's doses from the last confirmed snapshot, read-only. */
export function OfflineDoses({
  doses,
  members,
  fmt,
  syncedAt,
  me,
  queue,
  canRecord,
  onRecord,
  onReview,
  onError,
}: {
  doses: Dose[];
  members: Member[];
  fmt: (iso?: string | null) => string;
  syncedAt: string;
  me: string;
  queue: QueuedDose[];
  /** False when this browser cannot store offline actions or another action is being saved. */
  canRecord: boolean;
  /** Saves the action on this device; rejects when it could not be stored. */
  onRecord: (d: Dose, ack: DoseAck) => Promise<void>;
  onReview: () => void;
  onError: (message: string) => void;
}) {
  const [saving, setSaving] = useState(false);
  async function record(d: Dose, next: 'TAKEN' | 'SKIPPED') {
    const b = askDoseAck(d, next, me);
    if (!b) return;
    setSaving(true);
    try {
      await onRecord(d, b);
    } finally {
      setSaving(false);
    }
  }
  const at = (d: Dose) => Date.parse(d.scheduledAt || d.actedAt || '1970-01-01T00:00:00Z');
  const sorted = [...doses].sort((a, b) => at(a) - at(b));
  return (
    <section>
      <h2>Dose tracker</h2>
      <p className="muted" role="status">
        Offline copy of today&apos;s doses from {syncedAt}. Someone else may have recorded a dose
        since then. Taken and Skipped are saved on this device and sent when you reconnect.
      </p>
      {sorted.length ? (
        sorted.map((d) => (
          <article className="card" key={d.id}>
            <h3>{d.medicationName}</h3>
            <p>
              {d.dosage} · {fmt(d.scheduledAt || d.actedAt)}
            </p>
            {entryForDose(queue, d.id) ? (
              <PendingDose q={entryForDose(queue, d.id)!} d={d} onReview={onReview} />
            ) : (
              <p className="status">Last confirmed: {title(d.status)}</p>
            )}
            {d.actedBy && d.actedAt && (
              <p>
                Recorded by {members.find((m) => m.userId === d.actedBy)?.name || 'a member'} at{' '}
                {fmt(d.actedAt)}
              </p>
            )}
            {!entryForDose(queue, d.id) &&
              d.doseType === 'SCHEDULED' &&
              ['SCHEDULED', 'MISSED'].includes(d.status) && (
                <div className="actions">
                  <button
                    className="primary"
                    disabled={!canRecord || saving}
                    onClick={safeHandler(onError, () => record(d, 'TAKEN'))}
                  >
                    Taken
                  </button>
                  <button
                    disabled={!canRecord || saving}
                    onClick={safeHandler(onError, () => record(d, 'SKIPPED'))}
                  >
                    Skipped
                  </button>
                </div>
              )}
          </article>
        ))
      ) : (
        <p>No doses for today in the last snapshot.</p>
      )}
    </section>
  );
}
export function Medications(p: Props) {
  const [create, setCreate] = useState(false),
    [date, setDate] = useState(() => groupDay(p.group.timezone)),
    [doseFilters, setDoseFilters] = useState<ListFilters>(doseDefaults),
    [regimenFilters, setRegimenFilters] = useState<ListFilters>(regimenDefaults);
  const base = '/groups/' + p.group.id,
    // Doses are ordered on the client by scheduled (or PRN action) time, so only the filters
    // go to the server; the sort choice picks the direction.
    logs = usePage(
      p,
      withListQuery(base + '/medication-logs?date=' + date, {
        sort: 'newest',
        values: doseFilters.values,
      }),
      pageReader('DosePage'),
    ),
    meds = usePage(
      p,
      withListQuery(base + '/medications', regimenFilters),
      pageReader('MedicationPage'),
    );
  const doseTime = (d: Dose) => Date.parse(d.scheduledAt || d.actedAt || '1970-01-01T00:00:00Z');
  return (
    <div className="columns">
      <section>
        <h2>Dose tracker</h2>
        <p>MISSED means unconfirmed, not proven omitted. Claims are coordination only.</p>
        <label className="filter-label">
          Date · {p.group.timezone}
          <input
            type="date"
            max="9999-12-31"
            required
            value={date}
            onChange={(e) => {
              if (e.target.value) setDate(e.target.value);
            }}
          />
        </label>
        <ListControls
          label="Filter and sort doses"
          value={doseFilters}
          onChange={setDoseFilters}
          defaults={doseDefaults}
          sortLabels={{ oldest: 'Earliest time first', newest: 'Latest time first' }}
          fields={[
            {
              kind: 'select',
              key: 'status',
              label: 'Status',
              options: ['SCHEDULED', 'TAKEN', 'SKIPPED', 'MISSED', 'CANCELLED'],
            },
            {
              kind: 'select',
              key: 'medicationId',
              label: 'Regimen',
              allLabel: 'All regimens',
              options: meds.items.map((m) => ({ value: m.id, label: m.name })),
            },
          ]}
        />
        {logs.items
          .slice()
          .sort((a, b) =>
            doseFilters.sort === 'oldest' ? doseTime(a) - doseTime(b) : doseTime(b) - doseTime(a),
          )
          .map((d) => (
            <DoseCard key={d.id + ':' + d.version} p={p} d={d} />
          ))}
        {!logs.items.length && (
          <article className="card">
            {logs.loading ? 'Loading…' : 'No recorded doses match this date and filter.'}
          </article>
        )}
        <PageMore data={logs} disabled={p.disabled} />
      </section>
      <section>
        <div className="section-head">
          <h2>Recorded regimens</h2>
          {manager(p) && (
            <button className="primary" disabled={p.disabled} onClick={() => setCreate(!create)}>
              New regimen
            </button>
          )}
        </div>
        {create && (
          <article className="card">
            <MedForm p={p} done={() => setCreate(false)} />
          </article>
        )}
        <ListControls
          label="Filter and sort regimens"
          value={regimenFilters}
          onChange={setRegimenFilters}
          defaults={regimenDefaults}
          fields={[
            { kind: 'search', key: 'q', label: 'Search name', placeholder: 'Medication name' },
            {
              kind: 'select',
              key: 'isActive',
              label: 'Status',
              allLabel: 'Active and stopped',
              options: [
                { value: 'true', label: 'Active' },
                { value: 'false', label: 'Stopped' },
              ],
            },
          ]}
        />
        {meds.items.map((m) => (
          <Regimen key={m.id + ':' + m.version} p={p} m={m} />
        ))}
        {!meds.items.length && (
          <p>{meds.loading ? 'Loading…' : 'No regimens match this filter.'}</p>
        )}
        <PageMore data={meds} disabled={p.disabled} />
      </section>
    </div>
  );
}
const eventLabels: Record<string, string> = {
  GROUP_CREATED: 'Care circle created',
  MEMBER_JOINED: 'Member joined',
  MEMBER_REMOVED: 'Member removed',
  TASK_COMPLETED: 'Handover completed',
  TASK_CORRECTED: 'Handover outcome corrected',
  DOCUMENT_UPLOADED: 'Document uploaded',
  MEDICATION_STARTED: 'Regimen recorded',
  MEDICATION_UPDATED: 'Regimen updated',
  MEDICATION_STOPPED: 'Regimen stopped',
  EMERGENCY_NOTE: 'Emergency coordination note',
};
function TimelineIcon({ type }: { type: string }) {
  const path = type.startsWith('MEDICATION_')
    ? 'M5 19a6 6 0 0 1 0-8l6-6a6 6 0 0 1 8 8l-6 6a6 6 0 0 1-8 0z M8 8l8 8'
    : type.startsWith('TASK_')
      ? 'M6 3h12v18H6z M9 12l2 2 4-4'
      : type.startsWith('MEMBER_')
        ? 'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M17 8h5'
        : type === 'EMERGENCY_NOTE'
          ? 'M4 4h16v13H9l-5 4z M8 8h8 M8 12h5'
          : 'M12 8v5l3 2 M3 12a9 9 0 1 0 3-7 M3 3v6h6';
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  );
}
function TimelineCard({ p, r }: { p: Props; r: Timeline }) {
  const kind = r.entryType.startsWith('MEDICATION_')
    ? 'medication'
    : r.entryType.startsWith('TASK_')
      ? 'task'
      : r.entryType === 'EMERGENCY_NOTE'
        ? 'emergency'
        : 'group';
  const actor =
    r.actorName ||
    p.members.find((m) => m.userId === r.actorId)?.name ||
    (r.actorId ? 'Member' : 'Not recorded');
  return (
    <li className={'timeline-event timeline-' + kind}>
      <div className="timeline-marker">
        <TimelineIcon type={r.entryType} />
      </div>
      <article className="timeline-card">
        <div className="timeline-card-top">
          <div>
            <span className="timeline-category">
              {eventLabels[r.entryType] || title(r.entryType)}
            </span>
            <h3>{r.sourceTitle || r.title}</h3>
          </div>
          <time dateTime={r.occurredAt}>{p.fmt(r.occurredAt)}</time>
        </div>
        <p className="timeline-actor">
          Recorded by <strong>{actor}</strong>
        </p>
        {r.summary && (
          <div className="timeline-summary">
            <small>
              {kind === 'task'
                ? 'Outcome summary'
                : kind === 'medication'
                  ? 'Recorded instructions'
                  : 'Note'}
            </small>
            <p>{r.summary}</p>
          </div>
        )}
        {r.details && r.details.length > 0 && (
          <dl className="timeline-details">
            {r.details.map((d, i) => (
              <div key={i}>
                <dt>{d.label}</dt>
                <dd>{d.kind === 'DATETIME' ? p.fmt(d.value) : d.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {r.detailBasis === 'PARTIAL' && (
          <p className="timeline-unavailable">Some original event details were not recorded.</p>
        )}
      </article>
    </li>
  );
}
const auditEntityLabels: Record<string, string> = {
  GROUP: 'Care circle',
  MEMBERSHIP: 'Membership',
  INVITE: 'Invite',
  TASK: 'Handover',
  MEDICATION: 'Regimen',
  DOSE: 'Dose',
  DOCUMENT: 'Document',
  TIMELINE: 'Timeline note',
  NOTIFICATION: 'Notification',
};
const dateRangeFields = [
  { kind: 'date', key: 'fromDay', label: 'From' },
  { kind: 'date', key: 'toDay', label: 'To' },
] as const;
function AuditTrail(p: Props) {
  const [filters, setFilters] = useState<ListFilters>(emptyFilters);
  const list = usePage(
    p,
    withListQuery('/groups/' + p.group.id + '/audit-logs', withDayRange(filters, p.group.timezone)),
    pageReader('AuditPage'),
  );
  return (
    <section className="card timeline-panel">
      <div className="section-head">
        <div>
          <h2>Audit trail</h2>
          <p className="muted">Authorized activity and change history.</p>
        </div>
      </div>
      <ListControls
        label="Filter and sort the audit trail"
        value={filters}
        onChange={setFilters}
        fields={[
          {
            kind: 'select',
            key: 'entityType',
            label: 'Record type',
            options: Object.entries(auditEntityLabels).map(([value, label]) => ({ value, label })),
          },
          ...dateRangeFields,
        ]}
      />
      {list.items.map((r) => (
        <div className="audit-line" key={r.id}>
          <div>
            <strong>{title(r.action)}</strong>
            <p>
              {r.actorType === 'SYSTEM'
                ? 'System'
                : r.actorName ||
                  p.members.find((m) => m.userId === r.actorId)?.name ||
                  'Member'}{' '}
              · {p.fmt(r.occurredAt)}
            </p>
            <small>
              {title(r.entityType)}
              {r.metadata?.changedFields?.length ? ' · ' + r.metadata.changedFields.join(', ') : ''}
            </small>
          </div>
          <details>
            <summary>Details</summary>
            <p>Request: {r.requestId}</p>
            {r.metadata?.oldVersion !== undefined && (
              <p>Previous version: {r.metadata.oldVersion}</p>
            )}
            {r.metadata?.newVersion !== undefined && <p>New version: {r.metadata.newVersion}</p>}
          </details>
        </div>
      ))}
      {!list.items.length && (
        <div className="timeline-empty">
          {list.loading ? 'Loading audit trail…' : 'No authorized audit entries match this filter.'}
        </div>
      )}
      <PageMore data={list} disabled={p.disabled} />
    </section>
  );
}
export function History(p: Props) {
  const copy = useWording();
  const [note, setNote] = useState(''),
    [filters, setFilters] = useState<ListFilters>(emptyFilters),
    [adding, setAdding] = useState(false);
  const list = usePage(
    p,
    withListQuery('/groups/' + p.group.id + '/timeline', withDayRange(filters, p.group.timezone)),
    pageReader('TimelinePage'),
  );
  return (
    <div className="stack history-view">
      <section className="card timeline-panel">
        <div className="section-head">
          <div>
            <h2>Care timeline</h2>
            <p className="muted">
              Review care history and activity for {p.group.recipient?.name || 'this recipient'}.
            </p>
          </div>
          {manager(p) && (
            <button className="primary" disabled={p.disabled} onClick={() => setAdding(!adding)}>
              {adding ? 'Close note' : 'Add emergency note'}
            </button>
          )}
        </div>
        <ListControls
          label="Filter and sort the care timeline"
          value={filters}
          onChange={setFilters}
          fields={[
            {
              kind: 'select',
              key: 'entryType',
              label: 'Activity type',
              allLabel: 'All activity',
              options: Object.entries(eventLabels).map(([value, label]) => ({ value, label })),
            },
            ...dateRangeFields,
          ]}
        />
        {adding && manager(p) && (
          <form
            className="group-form care-form"
            onSubmit={safeHandler(p.onError, async (e) => {
              e.preventDefault();
              if (
                await run(p, '/groups/' + p.group.id + '/emergency-notes', 'POST', { text: note })
              ) {
                setNote('');
                setAdding(false);
              }
            })}
          >
            <label>
              Emergency coordination note
              <textarea
                required
                maxLength={2000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <p className="muted">{copy.historyNote}</p>
            <button className="primary" disabled={p.disabled}>
              Save note
            </button>
          </form>
        )}
        {list.items.length > 0 && (
          <ol className="timeline-list">
            {list.items.map((r) => (
              <TimelineCard p={p} r={r} key={r.id} />
            ))}
          </ol>
        )}
        {!list.items.length && (
          <div className="timeline-empty">
            {list.loading
              ? 'Loading care timeline…'
              : 'No authorized timeline entries match this filter.'}
          </div>
        )}
        <PageMore data={list} disabled={p.disabled} />
      </section>
      {manager(p) && <AuditTrail {...p} />}
    </div>
  );
}

/** Maps a notification to the timeline icon family used when nobody is named. */
const notificationIcon = (n: Notification) =>
  n.type === 'JOIN_REQUEST'
    ? 'MEMBER_JOINED'
    : n.type.startsWith('DOSE_')
      ? 'MEDICATION_STARTED'
      : n.type.startsWith('TASK_')
        ? 'TASK_COMPLETED'
        : n.type;

export function Inbox(
  p: Props & {
    groups: Group[];
    /** Opens the record a notification is about (another circle's too). */
    onOpen: (n: Notification, target: NotificationTarget) => void;
    /** Called after notifications were marked read, so the unread badge can refresh. */
    onRead: () => void;
  },
) {
  const [filters, setFilters] = useState<ListFilters>(emptyFilters),
    [marking, setMarking] = useState(false);
  const list = usePage(p, withListQuery('/notifications', filters), pageReader('NotificationPage'));
  const groups = groupNotifications(list.items),
    anyUnread = list.items.some((n) => n.state === 'UNREAD'),
    blocked = p.disabled || marking;
  async function markOne(n: Notification) {
    if (await run(p, '/notifications/' + n.id + '/read', 'POST', undefined, n.version)) {
      p.onRead();
      await list.load();
    }
  }
  /** One request for every unread notification, or for those about one handover. */
  async function markAll(sourceId?: string) {
    if (blocked) return false;
    setMarking(true);
    try {
      await readResponse(
        p.request,
        'NotificationReadAll',
        '/notifications/read-all' + (sourceId ? '?sourceId=' + encodeURIComponent(sourceId) : ''),
        { method: 'POST' },
      );
      p.onRead();
      await list.load();
      return true;
    } catch (e) {
      p.onError(e instanceof Error ? title(e.message) : 'Unable to mark notifications as read');
      return false;
    } finally {
      setMarking(false);
    }
  }
  async function open(n: Notification, target: NotificationTarget, unreadInGroup: number) {
    // Opening is reading: the entry (and earlier updates on the same handover) is marked read.
    if (unreadInGroup > 1 && n.sourceId) {
      if (!(await markAll(n.sourceId))) return;
    } else if (n.state === 'UNREAD') {
      if (!(await run(p, '/notifications/' + n.id + '/read', 'POST', undefined, n.version))) return;
      p.onRead();
    }
    p.onOpen(n, target);
  }
  return (
    <div className="stack">
      <article className="card">
        <div className="section-head">
          <h2>Notification inbox</h2>
          {anyUnread && (
            <button
              type="button"
              disabled={blocked}
              onClick={safeHandler(p.onError, async () => {
                await markAll();
              })}
            >
              Mark all as read
            </button>
          )}
        </div>
        <p className="muted">
          Updates on handovers and doses in your care circles, newest first. Open one to go to the
          record it is about.
        </p>
        <ListControls
          label="Filter and sort notifications"
          value={filters}
          onChange={setFilters}
          fields={[
            {
              kind: 'select',
              key: 'state',
              label: 'State',
              options: ['UNREAD', 'READ', 'RESOLVED'],
            },
          ]}
        />
      </article>
      {groups.map(({ head: n, earlier }) => {
        const text = notificationText(n, p.me),
          target = notificationTarget(n),
          initial = notificationInitial(n),
          unread = n.state === 'UNREAD',
          unreadInGroup = [n, ...earlier].filter((x) => x.state === 'UNREAD').length,
          ago = timeAgo(n.createdAt);
        return (
          <article
            className={'card notification' + (unreadInGroup ? ' notification-unread' : '')}
            key={n.id}
          >
            <div className="section-head">
              <div className="notification-main">
                <span className="avatar" aria-hidden="true">
                  {initial || <TimelineIcon type={notificationIcon(n)} />}
                </span>
                <div>
                  <h3>{text.title}</h3>
                  {text.detail && <p className="notification-detail">{text.detail}</p>}
                </div>
              </div>
              <span className="status">
                {n.priority === 'HIGH' ? 'High priority · ' : ''}
                {title(n.state)}
              </span>
            </div>
            <p className="muted">
              {p.groups.find((g) => g.id === n.groupId)?.name || 'Authorized care circle'} ·{' '}
              <time dateTime={n.createdAt}>
                {ago ? ago + ' (' + p.fmt(n.createdAt) + ')' : p.fmt(n.createdAt)}
              </time>
            </p>
            {earlier.length > 0 && (
              <details className="notification-earlier">
                <summary>
                  {earlier.length === 1 ? '1 earlier update' : earlier.length + ' earlier updates'}
                </summary>
                <ul>
                  {earlier.map((x) => (
                    <li key={x.id}>
                      {notificationText(x, p.me).title}
                      <span className="muted">
                        {' '}
                        · {timeAgo(x.createdAt) || p.fmt(x.createdAt)}
                        {x.state === 'UNREAD' ? ' · Unread' : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <div className="actions">
              {target && (
                <button
                  type="button"
                  className="primary"
                  disabled={blocked}
                  onClick={safeHandler(p.onError, () => open(n, target, unreadInGroup))}
                >
                  {target.action}
                </button>
              )}
              {unread && (
                <button
                  type="button"
                  disabled={blocked}
                  onClick={safeHandler(p.onError, () => markOne(n))}
                >
                  Mark as read
                </button>
              )}
            </div>
          </article>
        );
      })}
      {!list.items.length && (
        <article className="card">
          {list.loading
            ? 'Loading inbox…'
            : filters.values.state
              ? 'No notifications match this filter.'
              : 'You have no notifications yet. Updates from your care circles will appear here.'}
        </article>
      )}
      <PageMore data={list} disabled={p.disabled} />
    </div>
  );
}
