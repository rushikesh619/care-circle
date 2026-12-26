// Uploading a document: the form, used on its own inside a handover's completion dialog and in
// a side panel on the Vault page. The file is checked the moment it is chosen, its name suggests
// a title, and the four steps of the upload are shown as they pass. The requests are the ones
// the form always sent: a private upload slot, the file, the check, then the document record.
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
} from 'react';
import type { Document, Group, Task, Upload } from './api-types';
import { human, readResponse, type ApiRequest, type RequestBody } from './api-response';
import { useWording } from './app-mode-store';
import {
  categories,
  categoryLabels,
  fileProblem,
  sizeText,
  storableTypes,
  titleFromFileName,
  uploadErrors,
  uploadProgress,
  uploadSteps,
  type Category,
  type UploadErrors,
  type UploadStage,
} from './document-rules.mts';
import { dayBounds } from './date-limits.mts';
import { todayIn } from './medication-rules.mts';
import { safeHandler } from './safe-handler';
import { Dialog, useConfirm } from './ui/Dialog';
import { Icon } from './ui/Icon';
import { useDiscardGuard } from './ui/use-discard-guard';
import { useLatestCallback } from './use-latest-callback';

type UploadProps = {
  group: Group;
  tasks?: Task[];
  /** The handover this upload is evidence for; the form then offers no other. */
  task?: Task;
  me: string;
  request: ApiRequest;
  disabled: boolean;
  onError: (s: string) => void;
  onCommitted: (d: Document) => void;
  setTransferBusy?: (b: boolean) => void;
};
type FormProps = UploadProps & {
  /** In the side panel: Cancel sits next to the upload button in the panel's footer. */
  cancel?: () => void;
  onDirty?: (dirty: boolean) => void;
  onBusy?: (busy: boolean) => void;
};

const err = (e: unknown) =>
  e instanceof Error ? human(e.message) : 'Unable to complete document operation';
const hash = async (f: File) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer())))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
const stageText: Record<UploadStage, string> = {
  idle: '',
  preparing: 'Preparing secure upload…',
  uploading: 'Uploading file…',
  checking: 'Checking the file…',
  saving: 'Saving document…',
  saved: 'Document saved.',
};

function UploadForm(p: FormProps) {
  const copy = useWording();
  const ids = useId();
  const zone = p.group.timezone;
  const [file, setFile] = useState<File | null>(null),
    [fileError, setFileError] = useState(''),
    [dragging, setDragging] = useState(false),
    [title, setTitle] = useState(''),
    // The title the form suggested, so a later file may replace it but never what was typed.
    [suggested, setSuggested] = useState(''),
    [category, setCategory] = useState<Category>('OTHER'),
    [date, setDate] = useState(() => todayIn(zone)),
    [summary, setSummary] = useState(''),
    [provenance, setProvenance] = useState('USER_ENTERED'),
    [shared, setShared] = useState(false),
    [ack, setAck] = useState(false),
    [taskId, setTaskId] = useState(p.task?.id || ''),
    [busy, setBusy] = useState(false),
    [stage, setStage] = useState<UploadStage>('idle'),
    [note, setNote] = useState(''),
    [errors, setErrors] = useState<UploadErrors>({}),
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
    mounted = useRef(true),
    picker = useRef<HTMLInputElement>(null),
    camera = useRef<HTMLInputElement>(null);
  const { confirm, dialog: question } = useConfirm();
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
  const dirty = !!file || !!title.trim() || !!summary.trim() || ack,
    reportDirty = useLatestCallback((value: boolean) => p.onDirty?.(value)),
    reportBusy = useLatestCallback((value: boolean) => p.onBusy?.(value));
  // Told to the panel before the browser handles the next key or click (a layout effect): told
  // any later, Escape pressed straight after typing closed the panel without asking first.
  useLayoutEffect(() => reportDirty(dirty), [dirty, reportDirty]);
  useLayoutEffect(() => reportBusy(busy), [busy, reportBusy]);
  const tasks = (p.task ? [p.task] : p.tasks || []).filter(
    (t) =>
      t.assigneeId === p.me &&
      t.assignmentStatus === 'ACCEPTED' &&
      !['COMPLETED', 'CANCELLED'].includes(t.executionStatus),
  );
  const caregiver = p.group.role === 'CAREGIVER',
    manager = ['PRIMARY_ADMIN', 'FAMILY_MEMBER'].includes(p.group.role),
    needsTask = caregiver || !!p.task,
    // An upload that was started is retried with the same file and details.
    fixed = !!flight.current;
  /** Takes a chosen or dropped file, or says at once why it cannot be stored. */
  function pick(next: File | null) {
    if (picker.current) picker.current.value = '';
    if (camera.current) camera.current.value = '';
    if (!next) return;
    const problem = fileProblem(next);
    if (problem) {
      setFile(null);
      setFileError(problem);
      return;
    }
    setFileError('');
    setErrors((e) => ({ ...e, file: undefined }));
    setFile(next);
    if (!title.trim() || title === suggested) {
      const fromName = titleFromFileName(next.name);
      setTitle(fromName);
      setSuggested(fromName);
    }
  }
  function drop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (busy || p.disabled || fixed) return;
    pick(e.dataTransfer.files[0] ?? null);
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || p.disabled || !configured) return;
    const t = tasks.find((x) => x.id === taskId);
    const found = uploadErrors({
      hasFile: !!file,
      title,
      date,
      today: todayIn(zone),
      needsTask,
      taskChosen: !!t,
      acknowledged: ack,
    });
    setErrors(found);
    if (!file || Object.keys(found).length) {
      p.onError('Some details need attention before this can be uploaded.');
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
      setStage('preparing');
      setNote(stageText.preparing);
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
        setNote('Checking upload status…');
        cmd.session = await readResponse(p.request, 'Upload', '/upload-sessions/' + cmd.session.id);
      }
      if (!cmd.session || (cmd.session.state === 'PENDING' && !cmd.started)) {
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
        setStage('uploading');
        setNote(stageText.uploading);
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
        setStage('checking');
        setNote(stageText.checking);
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
      setStage('saving');
      setNote(stageText.saving);
      const d = await readResponse(p.request, 'Document', '/groups/' + p.group.id + '/documents', {
        method: 'POST',
        headers: { 'Idempotency-Key': cmd.commit },
        body: JSON.stringify({ ...cmd.commitBody, uploadId: cmd.session.id }),
      });
      flight.current = null;
      if (mounted.current) {
        setStage('saved');
        setNote(stageText.saved);
        setFile(null);
        setTitle('');
        setSuggested('');
        setSummary('');
        setAck(false);
        p.onCommitted(d);
      }
    } catch (e) {
      if (mounted.current) {
        setNote('Not confirmed. Retry the same upload, or check the vault and start over.');
        p.onError(err(e));
      }
    } finally {
      if (mounted.current) setBusy(false);
      p.setTransferBusy?.(false);
    }
  }
  async function startOver() {
    const agreed = await confirm({
      title: 'Start this upload over?',
      message:
        'Check the vault for a saved document first. This drops the upload that was not confirmed.',
      confirmLabel: 'Start over',
      tone: 'danger',
    });
    if (!agreed) return;
    flight.current = null;
    setStage('idle');
    setNote('');
  }
  if (configured === null) return <p role="status">Checking whether documents can be uploaded…</p>;
  if (!configured)
    return (
      <div className="upload-unavailable">
        <p>Documents cannot be uploaded on this site right now.</p>
        <p className="muted">The document store is not set up for this environment.</p>
        {p.cancel && (
          <div className="actions ui-dialog-actions">
            <button type="button" onClick={p.cancel}>
              Close
            </button>
          </div>
        )}
      </div>
    );
  const describe = (field: keyof UploadErrors) => (errors[field] ? ids + field : undefined);
  const problem = (field: keyof UploadErrors) =>
    errors[field] && (
      <span id={ids + field} className="field-error">
        {errors[field]}
      </span>
    );
  const progress = uploadProgress(stage),
    fileNote = fileError || errors.file || '';
  return (
    <form
      className="group-form care-form upload-form"
      // Checked by uploadErrors instead, so every problem is named at its field at once.
      noValidate
      onSubmit={safeHandler(p.onError, submit)}
    >
      {question}
      <p className="muted">{copy.vaultFormats}</p>
      {!virusScanning && (
        <p className="muted" role="note">
          {copy.vaultUnscanned}
        </p>
      )}
      <fieldset className="upload-fields" disabled={busy || p.disabled || fixed}>
        <div
          className={
            'drop-zone' + (dragging ? ' dragging' : '') + (fileNote ? ' drop-zone-invalid' : '')
          }
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={drop}
        >
          <span className="drop-zone-icon" aria-hidden="true">
            <Icon name="upload" size={28} />
          </span>
          {/* The browser's own file control always reads "Choose file", whatever it is for, so
              two named buttons open the two hidden controls instead. */}
          <div className="file-choices">
            <button
              type="button"
              className="with-icon"
              aria-describedby={fileNote ? ids + 'fileerror' : undefined}
              onClick={() => picker.current?.click()}
            >
              <Icon name="file" size={18} />
              {file ? 'Choose another file' : 'Choose a file'}
            </button>
            <button
              type="button"
              className="with-icon take-photo"
              onClick={() => camera.current?.click()}
            >
              <Icon name="camera" size={18} />
              Take a photo
            </button>
          </div>
          <p className="muted drop-hint">Or drop a file here.</p>
          <input
            ref={picker}
            className="file-input"
            type="file"
            aria-label="File"
            aria-hidden="true"
            tabIndex={-1}
            accept={storableTypes.join(',')}
            onChange={(e) => pick(e.target.files?.[0] || null)}
          />
          <input
            ref={camera}
            className="file-input"
            type="file"
            aria-label="Camera photo"
            aria-hidden="true"
            tabIndex={-1}
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            onChange={(e) => pick(e.target.files?.[0] || null)}
          />
          {file && (
            <p className="chosen-file" role="status">
              Chosen: {file.name} · {sizeText(file.size)}
            </p>
          )}
          {fileNote && (
            <span id={ids + 'fileerror'} className="field-error" role="alert">
              {fileNote}
            </span>
          )}
        </div>
        <div className="field">
          <label>
            Title
            <input
              required
              maxLength={200}
              value={title}
              aria-invalid={!!errors.title}
              aria-describedby={describe('title')}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          {problem('title')}
        </div>
        <fieldset className="segmented">
          <legend>Category</legend>
          {categories.map((c) => (
            <label key={c} className={category === c ? 'segment selected' : 'segment'}>
              <input
                type="radio"
                name={ids + 'category'}
                value={c}
                checked={category === c}
                onChange={() => setCategory(c)}
              />
              {categoryLabels[c]}
            </label>
          ))}
        </fieldset>
        <div className="field">
          <label>
            Document date
            <input
              type="date"
              {...dayBounds('todayOrPast', todayIn(zone))}
              required
              value={date}
              aria-invalid={!!errors.date}
              aria-describedby={describe('date')}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          {problem('date')}
        </div>
        {!p.task && (
          <div className="field">
            <label>
              Linked handover{caregiver ? ' (required)' : ''}
              <select
                required={caregiver}
                value={taskId}
                aria-invalid={!!errors.task}
                aria-describedby={describe('task')}
                onChange={(e) => setTaskId(e.target.value)}
              >
                <option value="">No handover</option>
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </label>
            {problem('task')}
          </div>
        )}
        {manager && (
          <label className="inline-check">
            <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
            Share with caregivers
          </label>
        )}
        <details className="form-section">
          <summary>More details (optional)</summary>
          <label>
            Summary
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
        </details>
        <div className="field">
          <label className="inline-check">
            <input
              type="checkbox"
              checked={ack}
              required
              aria-invalid={!!errors.acknowledged}
              aria-describedby={describe('acknowledged')}
              onChange={(e) => setAck(e.target.checked)}
            />
            {copy.vaultConfirm}
          </label>
          {problem('acknowledged')}
        </div>
      </fieldset>
      {stage !== 'idle' && (
        <ol className="upload-steps" aria-label="Upload steps">
          {uploadSteps.map((label, i) => (
            <li
              key={label}
              className={
                i < progress.done ? 'done' : i === progress.current ? 'current' : undefined
              }
              aria-current={i === progress.current ? 'step' : undefined}
            >
              {label}
            </li>
          ))}
        </ol>
      )}
      {note && <p role="status">{note}</p>}
      <div className={p.cancel ? 'actions ui-dialog-actions' : 'actions'}>
        {p.cancel && (
          <button type="button" disabled={busy} onClick={p.cancel}>
            Cancel
          </button>
        )}
        {fixed && (
          <button
            type="button"
            disabled={busy || p.disabled}
            onClick={safeHandler(p.onError, startOver)}
          >
            Start over
          </button>
        )}
        <button className="primary" disabled={busy || p.disabled}>
          {busy ? 'Uploading…' : fixed ? 'Retry same upload' : 'Upload document'}
        </button>
      </div>
    </form>
  );
}

/** The upload form on its own, inside another screen (a handover's completion dialog). */
export function VaultUpload(p: UploadProps) {
  return <UploadForm {...p} />;
}

/** The upload form in a side panel of the Vault page. */
export function VaultUploadPanel(p: UploadProps & { close: () => void }) {
  const { close, ...rest } = p;
  const [dirty, setDirty] = useState(false),
    [busy, setBusy] = useState(false);
  const { requestClose, question } = useDiscardGuard(dirty, close);
  return (
    <Dialog
      title="Upload document"
      variant="drawer"
      size="wide"
      className="upload-dialog"
      errors
      busy={busy}
      onClose={requestClose}
    >
      {question}
      <UploadForm {...rest} cancel={requestClose} onDirty={setDirty} onBusy={setBusy} />
    </Dialog>
  );
}
