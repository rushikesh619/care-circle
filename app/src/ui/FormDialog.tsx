// A small form in a dialog, as every action that needs a word or a choice uses it: the title,
// errors shown inside, a question before unsaved input is thrown away, and a saving state. It
// closes only once `send` reports that the action went through.
import { useState, type FormEvent, type ReactNode } from 'react';
import { safeHandler } from '../safe-handler';
import { Dialog } from './Dialog';
import { useDiscardGuard } from './use-discard-guard';

export function FormDialog({
  heading,
  dirty,
  close,
  send,
  confirmLabel,
  disabled = false,
  onError,
  danger,
  wide,
  before,
  children,
}: {
  heading: string;
  /** Something was entered that closing would lose. */
  dirty: boolean;
  close: () => void;
  /** Sends the action; resolves true once it went through. */
  send: () => Promise<boolean>;
  confirmLabel: string;
  /** The page cannot send anything right now (another save is running, or offline). */
  disabled?: boolean;
  onError: (message: string) => void;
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
    if (disabled || saving) return;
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
      <form className="group-form care-form" onSubmit={safeHandler(onError, submit)}>
        {children}
        <div className="actions ui-dialog-actions">
          <button type="button" disabled={saving} onClick={requestClose}>
            Back
          </button>
          <button className={danger ? 'danger' : 'primary'} disabled={disabled || saving}>
            {saving ? 'Saving…' : confirmLabel}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
