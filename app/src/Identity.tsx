import { safeHandler } from './safe-handler';
import { useDataMode, useWording } from './app-mode-store';
import React, { useEffect, useRef, useState } from 'react';
import { PasswordInput } from './PasswordInput';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_RULE,
  RECOVERY_CODE_HELP,
} from './account-rules.mts';
import { RESEND_COOLDOWN_SECONDS, resendLabel, resendWait } from './resend-timer.mts';
import {
  CODE_DIGITS,
  cleanCode,
  identityError,
  loadPending,
  savePending,
} from './identity-code-rules.mts';
import {
  choosesPassword,
  codeLabel,
  identityProblem,
  identityView,
  secondStepRefused,
  submitLabel,
  viewFields,
  viewTitle,
  type IdentityMode,
  type IdentityProblem,
} from './identity-view-rules.mts';
import { CodeField } from './ui/CodeField';
import { Field } from './ui/Field';
import { parseAuthSession, type AuthSession } from './auth-types';
type Request = (path: string, options?: RequestInit) => Promise<unknown>;
export function Identity({
  request,
  onAuthenticated,
  busy,
  setBusy,
  onError,
  onFixture,
}: {
  request: Request;
  onAuthenticated: (a: AuthSession, usedRecoveryCode: boolean) => Promise<void>;
  busy: boolean;
  setBusy: (b: boolean) => void;
  onError: (s: string) => void;
  onFixture: (token: string) => Promise<void>;
}) {
  const copy = useWording(),
    realFlow = useDataMode() === 'real';
  // A reload while a code is awaited returns to that step instead of to Sign in.
  const [pending] = useState(() => loadPending());
  const [mode, setMode] = useState<IdentityMode>(pending?.mode ?? 'login'),
    [identifier, setIdentifier] = useState(pending?.identifier ?? ''),
    [name, setName] = useState(''),
    [password, setPassword] = useState(''),
    [code, setCode] = useState(''),
    [fixture, setFixture] = useState(''),
    [notice, setNotice] = useState(''),
    [problem, setProblem] = useState<IdentityProblem | null>(null),
    [needsMfa, setNeedsMfa] = useState(false),
    [useRecovery, setUseRecovery] = useState(false),
    // The email address (and, when verifying, the password) came from the screen before this
    // one, so it is kept and sent instead of being asked for again. Never true after a reload.
    [carried, setCarried] = useState(false),
    [resendAllowedAt, setResendAllowedAt] = useState(
      pending ? pending.sentAt + RESEND_COOLDOWN_SECONDS * 1000 : 0,
    ),
    [clock, setClock] = useState(() => Date.now());
  const wait = resendWait(resendAllowedAt, clock),
    view = identityView(mode, needsMfa),
    fields = viewFields(view, carried),
    recovery = view === 'second-step' && useRecovery,
    // The account a later screen is about, shown in place of the fields it was typed in.
    account =
      view === 'second-step' || (carried && (view === 'verify' || view === 'reset-confirm'));
  useEffect(() => {
    if (resendAllowedAt <= Date.now()) return;
    const timer = setInterval(() => {
      const now = Date.now();
      setClock(now);
      if (now >= resendAllowedAt) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [resendAllowedAt]);
  // A new screen is read from its title: focus moves there, except when the page first opens.
  const title = useRef<HTMLHeadingElement>(null),
    shown = useRef(view);
  useEffect(() => {
    if (shown.current === view) return;
    shown.current = view;
    title.current?.focus();
  }, [view]);
  /** A code was requested: start the resend countdown and remember the step for a reload. */
  function codeRequested(step: 'verify' | 'reset-confirm') {
    const now = Date.now();
    savePending({ mode: step, identifier: identifier.trim(), sentAt: now });
    setClock(now);
    setResendAllowedAt(now + RESEND_COOLDOWN_SECONDS * 1000);
  }
  /** A refusal the person can act on is explained on the card; anything else is reported. */
  function fail(e: unknown) {
    const known = identityProblem(view, e, fields);
    if (known) setProblem(known);
    else onError(identityError(mode, e));
  }
  async function resend() {
    if (busy || wait > 0 || !identifier.trim()) return;
    setBusy(true);
    onError('');
    setProblem(null);
    try {
      await request(mode === 'verify' ? '/auth/verify/resend' : '/auth/password-reset/request', {
        method: 'POST',
        body: JSON.stringify({ identifier }),
      });
      codeRequested(mode === 'verify' ? 'verify' : 'reset-confirm');
      setCode('');
      setNotice(
        'If this address is eligible, a new code is on its way and earlier codes stop working. Check your inbox and spam folder.',
      );
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  function change(next: IdentityMode) {
    savePending(null);
    setMode(next);
    setNeedsMfa(false);
    setUseRecovery(false);
    setCarried(false);
    setPassword('');
    setCode('');
    setNotice('');
    setProblem(null);
    onError('');
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    onError('');
    setProblem(null);
    try {
      if (mode === 'fixture') {
        await onFixture(fixture.trim());
        setFixture('');
        return;
      }
      if (mode === 'reset-request' || mode === 'reset-confirm') {
        const confirming = mode === 'reset-confirm';
        await request('/auth/password-reset/' + (confirming ? 'confirm' : 'request'), {
          method: 'POST',
          body: JSON.stringify(confirming ? { identifier, code, password } : { identifier }),
        });
        change(confirming ? 'login' : 'reset-confirm');
        if (!confirming) {
          codeRequested('reset-confirm');
          setCarried(true);
        }
        setNotice(
          confirming
            ? 'Password reset complete. Sign in again; your existing authenticator is still required if enrolled.'
            : copy.resetSent,
        );
        return;
      }
      const body =
        mode === 'register'
          ? { name, identifier, password }
          : mode === 'verify'
            ? { identifier, code, password }
            : {
                identifier,
                password,
                ...(needsMfa ? (useRecovery ? { recoveryCode: code } : { mfaCode: code }) : {}),
              };
      const result = await request('/auth/' + mode, { method: 'POST', body: JSON.stringify(body) });
      if (mode === 'register') {
        const registeredPassword = password;
        change('verify');
        setPassword(registeredPassword);
        setCarried(true);
        codeRequested('verify');
        setNotice(copy.registerSent);
      } else {
        savePending(null);
        setPassword('');
        setCode('');
        await onAuthenticated(parseAuthSession(result), needsMfa && useRecovery);
      }
    } catch (e) {
      if (mode === 'login' && e instanceof Error && e.message === 'MFA_REQUIRED') {
        // Asked for a second time: the code that was just sent was not accepted.
        if (needsMfa) setProblem(secondStepRefused(useRecovery));
        setNeedsMfa(true);
        setCode('');
      } else fail(e);
    } finally {
      setBusy(false);
    }
  }
  const codeField = fields.code && (
    <Field
      label={codeLabel(view, recovery)}
      problem={problem?.at === 'code' ? problem.text : undefined}
    >
      {(control) =>
        recovery ? (
          <input
            {...control}
            inputMode="text"
            autoComplete="one-time-code"
            pattern="[A-Za-z2-7 \-]{12,20}"
            placeholder="XXXX-XXXX-XXXX"
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        ) : (
          <CodeField
            {...control}
            digits={CODE_DIGITS}
            required
            value={code}
            onChange={(e) => setCode(cleanCode(e.target.value))}
          />
        )
      }
    </Field>
  );
  return (
    <article className="card login identity-card">
      <h1 ref={title} tabIndex={-1}>
        {viewTitle(view)}
      </h1>
      {view === 'register' && <p className="muted">{copy.registerHint}</p>}
      {view === 'reset-request' && (
        <p className="muted">
          Enter the email address of your account. If it has an account, a reset code is sent to it.
        </p>
      )}
      {view === 'verify' && !carried && (
        <p className="muted">
          Enter the {CODE_DIGITS}-digit code from your email and the password you registered with.
          No code? Check spam, then use Resend code once the timer allows it.
        </p>
      )}
      {view === 'second-step' && (
        <p className="muted">
          {recovery
            ? 'Enter one of your recovery codes.'
            : 'Enter the six-digit code from your authenticator app.'}
        </p>
      )}
      {account && (
        <p className="identity-account">
          <span>
            {view === 'second-step'
              ? 'Signing in as '
              : view === 'verify'
                ? 'Verifying '
                : 'Resetting the password for '}
            <strong>{identifier.trim()}</strong>
          </span>
          <button
            type="button"
            className="link-button"
            disabled={busy}
            onClick={() =>
              change(
                view === 'second-step' ? 'login' : view === 'verify' ? 'register' : 'reset-request',
              )
            }
          >
            {view === 'second-step' ? 'Use a different account' : 'Change email'}
          </button>
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <form onSubmit={safeHandler(onError, submit)}>
        {problem?.at === 'form' && (
          <p className="form-problem" role="alert">
            {problem.text}
          </p>
        )}
        {view === 'fixture' && (
          <Field label="Fixture token">
            {(control) => (
              <PasswordInput
                {...control}
                autoComplete="off"
                required
                value={fixture}
                onChange={(e) => setFixture(e.target.value)}
              />
            )}
          </Field>
        )}
        {fields.name && (
          <Field label="Your name">
            {(control) => (
              <input
                {...control}
                required
                maxLength={200}
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </Field>
        )}
        {fields.email && (
          <Field label="Email address">
            {(control) => (
              <input
                {...control}
                type="email"
                required
                placeholder="you@example.com"
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
              />
            )}
          </Field>
        )}
        {view === 'reset-confirm' && codeField}
        {fields.password && (
          <Field
            label={view === 'reset-confirm' ? 'New password' : 'Password'}
            hint={choosesPassword(view) ? PASSWORD_RULE : undefined}
          >
            {(control) => (
              <PasswordInput
                {...control}
                required
                minLength={PASSWORD_MIN_LENGTH}
                maxLength={PASSWORD_MAX_LENGTH}
                autoComplete={choosesPassword(view) ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            )}
          </Field>
        )}
        {view !== 'reset-confirm' && codeField}
        {view === 'second-step' && (
          <div className="recovery-help">
            {recovery && <p className="muted">{RECOVERY_CODE_HELP}</p>}
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setUseRecovery(!useRecovery);
                setCode('');
                setProblem(null);
              }}
            >
              {useRecovery
                ? 'Use my authenticator app instead'
                : 'Lost your phone? Use a recovery code'}
            </button>
          </div>
        )}
        <button className="primary identity-submit" disabled={busy}>
          {submitLabel(view, busy)}
        </button>
      </form>
      <div className="identity-links">
        {(view === 'verify' || view === 'reset-confirm') && (
          <button
            type="button"
            className="link-button"
            disabled={busy || wait > 0 || !identifier.trim()}
            onClick={safeHandler(onError, resend)}
          >
            {resendLabel(wait)}
          </button>
        )}
        {view === 'sign-in' && (
          <>
            <button
              type="button"
              className="link-button"
              disabled={busy}
              onClick={() => change('reset-request')}
            >
              Forgot password?
            </button>
            <p>
              New here?{' '}
              <button
                type="button"
                className="link-button"
                disabled={busy}
                onClick={() => change('register')}
              >
                Create an account
              </button>
            </p>
            <p>
              Registered, but not verified yet?{' '}
              <button
                type="button"
                className="link-button"
                disabled={busy}
                onClick={() => change('verify')}
              >
                Enter a verification code
              </button>
            </p>
          </>
        )}
        {view === 'register' && (
          <p>
            Already have an account?{' '}
            <button
              type="button"
              className="link-button"
              disabled={busy}
              onClick={() => change('login')}
            >
              Sign in
            </button>
          </p>
        )}
        {view !== 'sign-in' && view !== 'register' && view !== 'second-step' && (
          <button
            type="button"
            className="link-button"
            disabled={busy}
            onClick={() => change('login')}
          >
            Back to sign in
          </button>
        )}
        {/* Opening a session from a pasted token is a testing aid; the real flow does not offer it. */}
        {!realFlow && view === 'sign-in' && (
          <button
            type="button"
            className="link-button"
            disabled={busy}
            onClick={() => change('fixture')}
          >
            Use existing test fixture token
          </button>
        )}
      </div>
    </article>
  );
}
