import { safeHandler } from './safe-handler';
import { useEffect, useRef, useState } from 'react';
export type Toast = { id: string; kind: 'success' | 'error' | 'info'; message: string };
function ToastItem({ item, dismiss }: { item: Toast; dismiss: (id: string) => void }) {
  useEffect(() => {
    const timer = window.setTimeout(() => dismiss(item.id), item.kind === 'error' ? 12000 : 6500);
    return () => window.clearTimeout(timer);
  }, [item.id, item.kind, dismiss]);
  return (
    <div className={'toast toast-' + item.kind} role={item.kind === 'error' ? 'alert' : 'status'}>
      <span className="toast-symbol" aria-hidden="true">
        {item.kind === 'success' ? '✓' : item.kind === 'error' ? '!' : 'i'}
      </span>
      <div>
        <strong>
          {item.kind === 'success'
            ? 'Success'
            : item.kind === 'error'
              ? 'Action needs attention'
              : 'Information'}
        </strong>
        <p>{item.message}</p>
      </div>
      <button type="button" aria-label="Dismiss notification" onClick={() => dismiss(item.id)}>
        ×
      </button>
    </div>
  );
}
export function Toasts({ items, dismiss }: { items: Toast[]; dismiss: (id: string) => void }) {
  return (
    <div className="toast-stack" role="group" aria-label="Notifications">
      {items.map((item) => (
        <ToastItem key={item.id} item={item} dismiss={dismiss} />
      ))}
    </div>
  );
}
export function StepUp({
  verify,
  cancel,
}: {
  verify: (code: string) => Promise<void>;
  cancel: () => void;
}) {
  const [code, setCode] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="mfa-dialog"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) cancel();
      }}
      aria-labelledby="stepup-title"
    >
      <h2 id="stepup-title">Confirm your identity</h2>
      <p>
        Your login session is still active. Enter a fresh six-digit authenticator code to authorize
        this sensitive action.
      </p>
      <form
        className="group-form"
        onSubmit={safeHandler(setError, async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          setError('');
          try {
            await verify(code);
          } catch (e) {
            setError(e instanceof Error ? e.message.replaceAll('_', ' ') : 'Unable to verify');
            setCode('');
          } finally {
            setBusy(false);
          }
        })}
      >
        <label>
          Authenticator code
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            required
            disabled={busy}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button className="primary" disabled={busy}>
            Confirm and continue
          </button>
          <button type="button" disabled={busy} onClick={cancel}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}
