import { safeHandler } from './safe-handler';
import { useEffect, useRef, useState } from 'react';
import { RECOVERY_CODE_HELP } from './account-rules.mts';
type ToastKind = 'success' | 'error' | 'info';
/** `reference`: the short code of the failed request an error is about, to quote to support. */
export type Toast = { id: string; kind: ToastKind; message: string; reference?: string };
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
        {item.reference && <small className="toast-reference">Reference {item.reference}</small>}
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
  /** `recovery`: the code is a recovery code (used up) instead of an authenticator code. */
  verify: (code: string, recovery: boolean) => Promise<void>;
  cancel: () => void;
}) {
  const [code, setCode] = useState(''),
    [recovery, setRecovery] = useState(false),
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
        {recovery
          ? 'Your login session is still active. Enter one of your unused recovery codes to authorize this sensitive action. The code cannot be used again.'
          : 'Your login session is still active. Enter a fresh six-digit authenticator code to authorize this sensitive action.'}
      </p>
      <form
        className="group-form"
        onSubmit={safeHandler(setError, async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          setError('');
          try {
            await verify(code, recovery);
          } catch (e) {
            setError(
              recovery && e instanceof Error && e.message === 'MFA_CODE_INVALID_OR_REUSED'
                ? 'That recovery code was not accepted. Check it, or use another unused code.'
                : e instanceof Error
                  ? e.message.replaceAll('_', ' ')
                  : 'Unable to verify',
            );
            setCode('');
          } finally {
            setBusy(false);
          }
        })}
      >
        <label>
          {recovery ? 'Recovery code' : 'Authenticator code'}
          <input
            inputMode={recovery ? 'text' : 'numeric'}
            autoComplete="one-time-code"
            pattern={recovery ? '[A-Za-z2-7 \\-]{12,20}' : '[0-9]{6}'}
            maxLength={recovery ? 20 : 6}
            placeholder={recovery ? 'XXXX-XXXX-XXXX' : undefined}
            required
            disabled={busy}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </label>
        {recovery && <p className="muted">{RECOVERY_CODE_HELP}</p>}
        <button
          type="button"
          className="link-button"
          disabled={busy}
          onClick={() => {
            setRecovery(!recovery);
            setCode('');
            setError('');
          }}
        >
          {recovery ? 'Use my authenticator app instead' : 'Lost your phone? Use a recovery code'}
        </button>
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
