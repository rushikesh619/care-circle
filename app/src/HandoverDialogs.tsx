// The small forms a handover's actions open: assign or reassign, a reason (decline, cancel) or
// a note, and the outcome (complete, or correct a completed one). Each sends the request the
// inline forms always sent, closes only once the server confirmed it, and keeps what was typed
// when the server refuses.
import { useState, type FormEvent, type ReactNode } from 'react';
import type { Task } from './api-types';
import type { RequestBody } from './api-response';
import type { CareProps } from './care-common';
import { noteSeverityLabels, noteSeverityOrder, type NoteSeverity } from './handover-display.mts';
import { safeHandler } from './safe-handler';
import { Dialog } from './ui/Dialog';
import { useDiscardGuard } from './ui/use-discard-guard';
import { VaultUpload } from './Vault';

/** Sends one action of a handover; resolves true once the server confirmed it. */
export type Act = (suffix: string, method: string, body: RequestBody) => Promise<boolean>;
type Common = { p: CareProps; t: Task; act: Act; close: () => void };

/** The frame the three dialogs share: title, error display, discard question and saving state. */
function ActionDialog({
  heading,
  p,
  dirty,
  close,
  send,
  confirmLabel,
  danger,
  wide,
  before,
  children,
}: {
  heading: string;
  p: CareProps;
  dirty: boolean;
  close: () => void;
  send: () => Promise<boolean>;
  confirmLabel: string;
  danger?: boolean;
  wide?: boolean;
  /** Shown above the form, outside it (a control with a form of its own). */
  before?: ReactNode;
  children: ReactNode;
}) {
  const [saving, setSaving] = useState(false);
  const { requestClose, question } = useDiscardGuard(dirty, close);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (p.disabled || saving) return;
    setSaving(true);
    try {
      if (await send()) close();
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog
      title={heading}
      size={wide ? 'wide' : 'default'}
      errors
      busy={saving}
      onClose={requestClose}
    >
      {question}
      {before}
      <form className="group-form care-form" onSubmit={safeHandler(p.onError, submit)}>
        {children}
        <div className="actions ui-dialog-actions">
          <button type="button" disabled={saving} onClick={requestClose}>
            Back
          </button>
          <button className={danger ? 'danger' : 'primary'} disabled={p.disabled || saving}>
            {saving ? 'Saving…' : confirmLabel}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function AssignDialog({ p, t, act, close }: Common) {
  const [assignee, setAssignee] = useState(''),
    [reason, setReason] = useState('');
  const current = p.members.find((m) => m.userId === t.assigneeId)?.name;
  return (
    <ActionDialog
      heading={t.assigneeId ? 'Reassign handover' : 'Assign handover'}
      p={p}
      dirty={!!assignee || !!reason}
      close={close}
      confirmLabel={t.assigneeId ? 'Confirm reassignment' : 'Confirm assignment'}
      send={() =>
        act('/assign', 'PATCH', {
          assigneeId: assignee,
          ...(t.assigneeId ? { reason: reason.trim() } : {}),
        })
      }
    >
      <p className="dialog-subject">
        <strong>{t.title}</strong>
        {current && <span> · now with {current}</span>}
      </p>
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
    </ActionDialog>
  );
}

const reasonCopy = {
  decline: { heading: 'Decline handover', confirm: 'Confirm decline' },
  cancel: { heading: 'Cancel handover', confirm: 'Confirm cancel' },
  note: { heading: 'Add a note', confirm: 'Confirm note' },
};

/** Declining and cancelling ask for a reason; a note asks for its text and how serious it is. */
export function ReasonDialog({
  p,
  t,
  act,
  close,
  mode,
}: Common & { mode: 'decline' | 'cancel' | 'note' }) {
  const [text, setText] = useState(''),
    [severity, setSeverity] = useState<NoteSeverity>('LOW');
  const send = () =>
    mode === 'decline'
      ? act('/respond', 'POST', {
          assignmentVersion: t.assignmentVersion,
          action: 'DECLINE',
          declineReason: text,
        })
      : mode === 'cancel'
        ? act('/cancel', 'POST', { reason: text })
        : act('/notes', 'POST', {
            assignmentVersion: t.assignmentVersion,
            text,
            severity,
            clientOccurredAt: new Date().toISOString(),
          });
  return (
    <ActionDialog
      heading={reasonCopy[mode].heading}
      p={p}
      dirty={!!text}
      close={close}
      confirmLabel={reasonCopy[mode].confirm}
      danger={mode === 'cancel'}
      send={send}
    >
      <p className="dialog-subject">
        <strong>{t.title}</strong>
      </p>
      {mode === 'cancel' && (
        <p className="muted">
          A cancelled handover cannot be reopened. Everyone following it is told.
        </p>
      )}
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
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
    </ActionDialog>
  );
}

/** Completing a handover, or correcting the outcome of a completed one. */
export function OutcomeDialog({
  p,
  t,
  act,
  close,
  mode,
}: Common & { mode: 'complete' | 'correct' }) {
  const [summary, setSummary] = useState(t.outcome?.summaryNote || ''),
    [docReason, setDocReason] = useState(t.outcome?.noDocumentReason || ''),
    [checkReason, setCheckReason] = useState(t.outcome?.incompleteChecklistReason || ''),
    [reason, setReason] = useState(''),
    // Evidence can only come from vault uploads (or the existing outcome), never typed IDs.
    [evidence, setEvidence] = useState<{ id: string; title: string }[]>(() =>
      (t.outcome?.uploadedDocIds || []).map((id) => ({ id, title: 'Previously linked document' })),
    ),
    [uploading, setUploading] = useState(false),
    [changed, setChanged] = useState(false);
  const incomplete = t.checklist.some((i) => !i.isDone);
  const edit =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      setChanged(true);
      set(value);
    };
  return (
    <ActionDialog
      heading={mode === 'complete' ? 'Complete handover' : 'Correct outcome'}
      p={p}
      dirty={changed}
      close={close}
      wide
      confirmLabel={mode === 'complete' ? 'Confirm completion' : 'Confirm correction'}
      send={() =>
        act('/' + mode, 'POST', {
          assignmentVersion: t.assignmentVersion,
          summaryNote: summary,
          uploadedDocIds: evidence.map((e) => e.id),
          ...(docReason.trim() && !evidence.length ? { noDocumentReason: docReason } : {}),
          ...(incomplete ? { incompleteChecklistReason: checkReason } : {}),
          ...(mode === 'correct' ? { reason } : {}),
        })
      }
      before={
        <section className="outcome-evidence" aria-labelledby="outcome-evidence-title">
          <p className="dialog-subject">
            <strong>{t.title}</strong>
          </p>
          <h3 id="outcome-evidence-title">Evidence documents</h3>
          {evidence.length ? (
            <ul className="evidence-list">
              {evidence.map((e) => (
                <li key={e.id}>
                  <span>{e.title}</span>
                  <button
                    type="button"
                    disabled={p.disabled}
                    aria-label={'Remove ' + e.title}
                    onClick={() => {
                      setChanged(true);
                      setEvidence((x) => x.filter((y) => y.id !== e.id));
                    }}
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
          {mode === 'complete' && (
            <>
              <button
                type="button"
                disabled={p.disabled}
                aria-expanded={uploading}
                onClick={() => setUploading(!uploading)}
              >
                {uploading ? 'Close evidence upload' : 'Upload completion evidence'}
              </button>
              {uploading && (
                <VaultUpload
                  {...p}
                  task={t}
                  onCommitted={(d) => {
                    setChanged(true);
                    setEvidence((x) =>
                      x.some((e) => e.id === d.id) ? x : [...x, { id: d.id, title: d.title }],
                    );
                    setUploading(false);
                  }}
                />
              )}
            </>
          )}
        </section>
      }
    >
      <label>
        Outcome summary
        <textarea
          required
          minLength={8}
          maxLength={2000}
          rows={4}
          value={summary}
          onChange={(e) => edit(setSummary)(e.target.value)}
        />
      </label>
      {t.requiresDocumentUpload && !evidence.length && (
        <label>
          Reason no document was provided
          <textarea
            required
            minLength={10}
            maxLength={500}
            value={docReason}
            onChange={(e) => edit(setDocReason)(e.target.value)}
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
            onChange={(e) => edit(setCheckReason)(e.target.value)}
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
            onChange={(e) => edit(setReason)(e.target.value)}
          />
        </label>
      )}
    </ActionDialog>
  );
}
