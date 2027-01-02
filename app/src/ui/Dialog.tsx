// Shared modal built on the browser's own <dialog>: the page behind is inert and does not scroll,
// focus stays inside, Escape closes it and focus returns to the control that opened it.
// `variant="drawer"` slides in from the right on wide screens and rises from the bottom on
// phones; `variant="fullscreen"` covers the whole window.
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { addErrorSink } from './error-sink.mts';
import { Icon } from './Icon';
import { restoreFocus } from './restore-focus';
import { lockScroll } from './scroll-lock.mts';
import { useLatestCallback } from '../use-latest-callback';

type DialogProps = {
  title: string;
  onClose: () => void;
  variant?: 'modal' | 'drawer' | 'fullscreen';
  /** While true the dialog cannot be closed (a save is in progress). */
  busy?: boolean;
  /** Element id of text that explains the dialog, read out with its title. */
  describedBy?: string;
  /**
   * Shows error messages inside the dialog while it is open (a form or anything that loads).
   * The page's own messages sit under the backdrop, where they cannot be read or dismissed.
   */
  errors?: boolean;
  /** `wide` for a form with several fields side by side. */
  size?: 'default' | 'wide';
  className?: string;
  children: ReactNode;
};

export function Dialog({
  title,
  onClose,
  variant = 'modal',
  busy = false,
  describedBy,
  errors = false,
  size = 'default',
  className,
  children,
}: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null),
    alert = useRef<HTMLParagraphElement>(null);
  const titleId = useId();
  const [error, setError] = useState('');
  useEffect(() => (errors ? addErrorSink(setError) : undefined), [errors]);
  // A message that arrives while the person has scrolled down a long form is brought into view.
  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);
  const close = useLatestCallback(() => {
    if (!busy) onClose();
  });
  // A layout effect, so that on removal the dialog is closed while it is still in the page:
  // only then does the browser hand focus back to the control that opened it.
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    el.showModal();
    // The page behind must not move under a finger or a wheel while the dialog is open.
    const unlock = lockScroll(document.documentElement, window.innerWidth);
    // The dialog has no padding of its own, so a click that lands on it is on the backdrop.
    const backdrop = (e: MouseEvent) => {
      if (e.target === el) close();
    };
    el.addEventListener('click', backdrop);
    return () => {
      el.removeEventListener('click', backdrop);
      el.close();
      unlock();
      restoreFocus(opener);
    };
  }, [close]);
  return (
    <dialog
      ref={dialog}
      className={
        'ui-dialog ui-dialog-' +
        variant +
        (size === 'wide' ? ' ui-dialog-wide' : '') +
        (className ? ' ' + className : '')
      }
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="ui-dialog-surface">
        <div className="ui-dialog-head">
          <h2 id={titleId}>{title}</h2>
          <button
            type="button"
            className="icon-button"
            aria-label="Close"
            disabled={busy}
            onClick={close}
          >
            <Icon name="close" />
          </button>
        </div>
        {/* Each new attempt starts without the previous attempt's message. */}
        <div className="ui-dialog-body" onSubmitCapture={() => setError('')}>
          {error && (
            <p ref={alert} className="ui-dialog-error" role="alert">
              {error}
            </p>
          )}
          {children}
        </div>
      </div>
    </dialog>
  );
}

export type ConfirmOptions = {
  title: string;
  /** What will happen, in a full sentence. */
  message: string;
  /** Names the action, e.g. "Sign out everywhere"; never just "OK". */
  confirmLabel: string;
  cancelLabel?: string;
  /** `danger` for actions that remove something or cannot be undone. */
  tone?: 'primary' | 'danger';
};

function ConfirmDialog({
  options,
  answer,
}: {
  options: ConfirmOptions;
  answer: (ok: boolean) => void;
}) {
  const messageId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  // The safe choice has focus first, so Enter on a freshly opened question changes nothing.
  useEffect(() => cancel.current?.focus(), []);
  // Drawn at the end of the page, not inside the view that asked: a question opened from a
  // drawer or a full-screen view is an ordinary small dialog and must not pick up that view's
  // padding, heading or button styles. As a modal it still opens on top of the view.
  return createPortal(
    <Dialog title={options.title} describedBy={messageId} onClose={() => answer(false)}>
      <p id={messageId}>{options.message}</p>
      <div className="actions ui-dialog-actions">
        <button ref={cancel} type="button" onClick={() => answer(false)}>
          {options.cancelLabel ?? 'Cancel'}
        </button>
        <button
          type="button"
          className={options.tone === 'danger' ? 'danger' : 'primary'}
          onClick={() => answer(true)}
        >
          {options.confirmLabel}
        </button>
      </div>
    </Dialog>,
    document.body,
  );
}

/**
 * Replaces `window.confirm`. `confirm(options)` resolves true or false once the person answers;
 * render `dialog` somewhere in the component that calls it.
 */
export function useConfirm() {
  const [question, setQuestion] = useState<ConfirmOptions | null>(null);
  const settle = useRef<((ok: boolean) => void) | null>(null);
  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        // A second question while one is open answers the first with "no".
        settle.current?.(false);
        settle.current = resolve;
        setQuestion(options);
      }),
    [],
  );
  const answer = useCallback((ok: boolean) => {
    settle.current?.(ok);
    settle.current = null;
    setQuestion(null);
  }, []);
  // Whoever is waiting when the component goes away gets "no", not a promise that never settles.
  useEffect(
    () => () => {
      settle.current?.(false);
      settle.current = null;
    },
    [],
  );
  return {
    confirm,
    dialog: question ? <ConfirmDialog options={question} answer={answer} /> : null,
  };
}
