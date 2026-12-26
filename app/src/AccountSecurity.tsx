// Account cards shown on the Settings page: display name, password, authenticator and recovery
// codes, and account deletion (filed as a privacy DELETE request, reviewed like every other
// privacy request). Settings.tsx decides which section each card sits in.
import React, { useEffect, useRef, useState } from 'react';
import { PasswordInput } from './PasswordInput';
import { human, readResponse, type ApiRequest } from './api-response';
import type { MfaRecoveryCodes, MfaRecoveryStatus, PrivacyRequest } from './api-types';
import { parseAuthSession, type AuthSession, type User } from './auth-types';
import { AuthenticatorSetup } from './AuthenticatorSetup';
import { safeHandler } from './safe-handler';
import { useLatestCallback } from './use-latest-callback';
import {
  DELETE_CONFIRMATION,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_RULE,
  RECOVERY_WARNING_AT,
  nameToSave,
  openDeletion,
  passwordProblem,
} from './account-rules.mts';
import { RecoveryCodeList } from './RecoveryCodeList';
import { useConfirm } from './ui/Dialog';

export type AccountProps = {
  request: ApiRequest;
  account: User;
  busy: boolean;
  setBusy: (b: boolean) => void;
  onError: (message: string) => void;
  onAccount: (user: User) => void;
  onSession: (session: AuthSession) => void;
  onMfaConfirmed: (recoveryCodesSaved?: boolean) => void;
  onPrivacyChanged: () => void;
  /** Open with "Replace authenticator" already started (after a recovery-code sign-in). */
  startReplacing?: boolean;
};
const message = (e: unknown, fallback: string) =>
  e instanceof Error ? human(e.message) : fallback;

export function ProfileCard({ request, account, busy, setBusy, onError, onAccount }: AccountProps) {
  const [name, setName] = useState(account.name);
  const next = nameToSave(name, account.name);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !next) return;
    setBusy(true);
    try {
      const user = await readResponse(request, 'User', '/account/profile', {
        method: 'PATCH',
        body: JSON.stringify({ name: next }),
      });
      onAccount({ ...account, ...user });
      setName(user.name);
    } catch (err) {
      onError(message(err, 'Unable to change your name'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="card">
      <h2>Your name</h2>
      <p className="muted">Shown to the people in your care circles.</p>
      <form className="group-form" onSubmit={safeHandler(onError, save)}>
        <label>
          Display name
          <input
            required
            maxLength={200}
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button className="primary" disabled={busy || !next}>
          Save name
        </button>
      </form>
    </article>
  );
}

export function PasswordCard({
  request,
  account,
  busy,
  setBusy,
  onError,
  onSession,
}: AccountProps) {
  const [current, setCurrent] = useState(''),
    [next, setNext] = useState(''),
    [confirm, setConfirm] = useState(''),
    [notice, setNotice] = useState('');
  const problem = passwordProblem(current, next, confirm);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (problem) return onError(problem);
    setBusy(true);
    setNotice('');
    try {
      const session = parseAuthSession(
        await request('/auth/password', {
          method: 'POST',
          body: JSON.stringify({ currentPassword: current, newPassword: next }),
        }),
      );
      onSession(session);
      setCurrent('');
      setNext('');
      setConfirm('');
      setNotice('Password changed. Every other device has been signed out.');
    } catch (err) {
      onError(
        err instanceof Error && err.message === 'CURRENT_PASSWORD_INCORRECT'
          ? 'The current password is not correct.'
          : message(err, 'Unable to change your password'),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="card">
      <h2>Password</h2>
      <p className="muted">
        Changing it signs out every other device.
        {account.mfaEnabled ? ' You may be asked for an authenticator code first.' : ''}
      </p>
      <form className="group-form" onSubmit={safeHandler(onError, save)}>
        <label>
          Current password
          <PasswordInput
            required
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </label>
        <label>
          New password ({PASSWORD_RULE})
          <PasswordInput
            required
            minLength={PASSWORD_MIN_LENGTH}
            maxLength={PASSWORD_MAX_LENGTH}
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
        </label>
        <label>
          Repeat new password
          <PasswordInput
            required
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </label>
        <button className="primary" disabled={busy || !!problem}>
          Change password
        </button>
        {notice && <p role="status">{notice}</p>}
      </form>
    </article>
  );
}

export function AuthenticatorCard(props: AccountProps) {
  const { request, account, busy, setBusy, onError, onMfaConfirmed, startReplacing } = props;
  const [replacing, setReplacing] = useState(!!startReplacing && !!account.mfaEnabled);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!startReplacing || !heading.current) return;
    heading.current.scrollIntoView?.({ block: 'start' });
    heading.current.focus();
  }, [startReplacing]);
  if (!account.mfaEnabled)
    return (
      <article className="card">
        <h2>Authenticator</h2>
        <AuthenticatorSetup
          request={request}
          busy={busy}
          setBusy={setBusy}
          onError={onError}
          onConfirmed={onMfaConfirmed}
        />
      </article>
    );
  return (
    <article className="card">
      <h2 ref={heading} tabIndex={-1}>
        Authenticator
      </h2>
      <p className="mfa-ready">✓ Authenticator configured</p>
      {replacing ? (
        <AuthenticatorSetup
          replacing
          request={request}
          busy={busy}
          setBusy={setBusy}
          onError={onError}
          onConfirmed={() => {
            setReplacing(false);
            onMfaConfirmed();
          }}
          onCancel={() => setReplacing(false)}
        />
      ) : (
        <div className="actions">
          <button type="button" disabled={busy} onClick={() => setReplacing(true)}>
            Replace authenticator (new phone)
          </button>
        </div>
      )}
      <RecoveryCodes {...props} />
    </article>
  );
}

function RecoveryCodes({ request, busy, setBusy, onError }: AccountProps) {
  const [status, setStatus] = useState<MfaRecoveryStatus | null>(null),
    [fresh, setFresh] = useState<MfaRecoveryCodes | null>(null);
  const live = useRef(true);
  const { confirm, dialog } = useConfirm();
  const load = useLatestCallback(async () => {
    try {
      const s = await readResponse(request, 'MfaRecoveryStatus', '/auth/mfa/recovery-codes');
      if (live.current) setStatus(s);
    } catch (e) {
      if (live.current) onError(message(e, 'Unable to load recovery codes'));
    }
  });
  useEffect(() => {
    live.current = true;
    void load();
    return () => {
      live.current = false;
    };
  }, [load]);
  async function generate() {
    if (busy) return;
    if (status?.remaining) {
      const agreed = await confirm({
        title: 'Generate new recovery codes?',
        message: 'Every earlier code stops working as soon as the new set is made.',
        confirmLabel: 'Replace my codes',
        tone: 'danger',
      });
      if (!agreed) return;
    }
    setBusy(true);
    try {
      const codes = await readResponse(request, 'MfaRecoveryCodes', '/auth/mfa/recovery-codes', {
        method: 'POST',
      });
      setFresh(codes);
      setStatus({ remaining: codes.codes.length, createdAt: codes.createdAt });
    } catch (e) {
      onError(message(e, 'Unable to generate recovery codes'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mfa-setup">
      {dialog}
      <h3>Recovery codes</h3>
      <p className="muted">
        Single-use codes that sign you in when your authenticator is unavailable, for example after
        losing your phone. Keep them somewhere safe and offline.
      </p>
      {fresh ? (
        <RecoveryCodeList
          codes={fresh}
          request={request}
          onError={onError}
          onDone={() => setFresh(null)}
        />
      ) : !status ? (
        <p>Loading…</p>
      ) : (
        <>
          <p role={status.remaining <= RECOVERY_WARNING_AT ? 'alert' : undefined}>
            {status.remaining
              ? status.remaining + ' unused code' + (status.remaining === 1 ? '' : 's') + ' left.'
              : 'You have no recovery codes yet.'}
            {status.remaining > 0 && status.remaining <= RECOVERY_WARNING_AT
              ? ' Generate a new set soon.'
              : ''}
          </p>
          <button
            type="button"
            className={status.remaining ? undefined : 'primary'}
            disabled={busy}
            onClick={safeHandler(onError, generate)}
          >
            {status.remaining ? 'Generate new codes' : 'Generate recovery codes'}
          </button>
        </>
      )}
    </div>
  );
}

export function DeleteAccountCard({
  request,
  busy,
  setBusy,
  onError,
  onPrivacyChanged,
}: AccountProps) {
  const [open, setOpen] = useState<PrivacyRequest | null | undefined>(undefined),
    [typed, setTyped] = useState(''),
    [command, setCommand] = useState<string | null>(null);
  const live = useRef(true);
  const load = useLatestCallback(async () => {
    try {
      const page = await readResponse(
        request,
        'PrivacyRequestPage',
        '/privacy-requests?limit=20&type=DELETE',
      );
      if (live.current) setOpen(openDeletion(page.items) ?? null);
    } catch (e) {
      if (live.current) onError(message(e, 'Unable to load deletion requests'));
    }
  });
  useEffect(() => {
    live.current = true;
    void load();
    return () => {
      live.current = false;
    };
  }, [load]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || typed !== DELETE_CONFIRMATION) return;
    // Keep the same key across retries so an uncertain response cannot file two requests.
    const key = command ?? crypto.randomUUID();
    setCommand(key);
    setBusy(true);
    try {
      const row = await readResponse(request, 'PrivacyRequest', '/privacy-requests', {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify({ type: 'DELETE' }),
      });
      setCommand(null);
      setTyped('');
      setOpen(row);
      onPrivacyChanged();
    } catch (err) {
      if (err && typeof err === 'object' && 'status' in err && Number(err.status) < 500)
        setCommand(null);
      onError(message(err, 'Unable to request account deletion'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="card">
      <h2>Delete account</h2>
      <p className="muted">
        Deletion is handled as a privacy request: a reviewer confirms it, then your account is
        deleted, you are signed out everywhere, you leave every care circle and handovers assigned
        to you go back to the circle. If you are the only admin of a circle that still has members,
        appoint another admin first. You can register again later with the same email.
      </p>
      {open === undefined ? (
        <p>Loading…</p>
      ) : open ? (
        <p role="status">
          Deletion requested on {new Date(open.requestedAt).toLocaleString()} · {human(open.status)}
          . Follow it under Privacy requests below.
        </p>
      ) : (
        <form className="group-form" onSubmit={safeHandler(onError, submit)}>
          <label>
            Type {DELETE_CONFIRMATION} to confirm
            <input autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </label>
          <button className="danger-outline" disabled={busy || typed !== DELETE_CONFIRMATION}>
            {command ? 'Retry deletion request' : 'Request account deletion'}
          </button>
        </form>
      )}
    </article>
  );
}
