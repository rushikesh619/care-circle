import { safeHandler } from './safe-handler';
import { loadDataMode, useDataMode, useWording } from './app-mode-store';
import { consentTerms } from './app-mode.mts';
import React, { useEffect, useState } from 'react';
import { AuthenticatorQr } from './AuthenticatorQr';
import { PasswordInput } from './PasswordInput';
import { readResponse } from './api-response';
import type { MfaRecoveryCodes } from './api-types';
import { RecoveryCodeList } from './RecoveryCodeList';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_RULE,
  RECOVERY_CODE_HELP,
} from './account-rules.mts';
import { authenticatorLink, isHandheld } from './authenticator-setup-rules.mts';
import { RESEND_COOLDOWN_SECONDS, resendLabel, resendWait } from './resend-timer.mts';
import {
  CODE_DIGITS,
  CODE_PATTERN,
  cleanCode,
  identityError,
  loadPending,
  savePending,
} from './identity-code-rules.mts';
import { HealthList } from './Groups';
import { earliestDob, todayIn } from './sos-rules.mts';
import {
  authorityChoices,
  creationBody,
  healthProblem,
  unknownHealth,
  type Authority,
  type HealthDraft,
} from './onboarding-rules.mts';
import {
  parseAuthSession,
  parseMfaEnrollment,
  parseCreatedGroup,
  type AuthSession,
  type MfaEnrollment,
} from './auth-types';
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
  const [mode, setMode] = useState<
      'login' | 'register' | 'verify' | 'fixture' | 'reset-request' | 'reset-confirm'
    >(pending?.mode ?? 'login'),
    [identifier, setIdentifier] = useState(pending?.identifier ?? ''),
    [name, setName] = useState(''),
    [password, setPassword] = useState(''),
    [code, setCode] = useState(''),
    [fixture, setFixture] = useState(''),
    [notice, setNotice] = useState(''),
    [needsMfa, setNeedsMfa] = useState(false),
    [useRecovery, setUseRecovery] = useState(false),
    [resendAllowedAt, setResendAllowedAt] = useState(
      pending ? pending.sentAt + RESEND_COOLDOWN_SECONDS * 1000 : 0,
    ),
    [clock, setClock] = useState(() => Date.now());
  const wait = resendWait(resendAllowedAt, clock),
    // A password is being chosen, not repeated: the rule is shown under the field.
    choosingPassword = mode === 'register' || mode === 'reset-confirm';
  useEffect(() => {
    if (resendAllowedAt <= Date.now()) return;
    const timer = setInterval(() => {
      const now = Date.now();
      setClock(now);
      if (now >= resendAllowedAt) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [resendAllowedAt]);
  /** A code was requested: start the resend countdown and remember the step for a reload. */
  function codeRequested(step: 'verify' | 'reset-confirm') {
    const now = Date.now();
    savePending({ mode: step, identifier: identifier.trim(), sentAt: now });
    setClock(now);
    setResendAllowedAt(now + RESEND_COOLDOWN_SECONDS * 1000);
  }
  async function resend() {
    if (busy || wait > 0 || !identifier.trim()) return;
    setBusy(true);
    onError('');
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
      onError(identityError(mode, e));
    } finally {
      setBusy(false);
    }
  }
  function change(next: typeof mode) {
    savePending(null);
    setMode(next);
    setNeedsMfa(false);
    setUseRecovery(false);
    setPassword('');
    setCode('');
    setNotice('');
    onError('');
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    onError('');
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
        if (!confirming) codeRequested('reset-confirm');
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
        setNeedsMfa(true);
        setCode('');
        setNotice(
          useRecovery
            ? 'That recovery code was not accepted. Check it, or use another unused code.'
            : 'Enter a fresh six-digit code from your authenticator app.',
        );
      } else onError(identityError(mode, e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="card login">
      <small>PRIVATE CARE WORKSPACE</small>
      <h1>
        {mode === 'login'
          ? 'Welcome back'
          : mode === 'register'
            ? 'Create your account'
            : mode === 'verify'
              ? 'Verify your email'
              : mode === 'reset-request'
                ? 'Reset your password'
                : mode === 'reset-confirm'
                  ? 'Confirm password reset'
                  : 'Open fixture session'}
      </h1>
      <p className="muted">{copy.registerHint}</p>
      <div className="identity-tabs">
        {(['login', 'register', 'verify'] as const).map((m) => (
          <button
            type="button"
            key={m}
            aria-pressed={mode === m}
            disabled={busy}
            onClick={() => change(m)}
          >
            {m === 'login' ? 'Sign in' : m === 'register' ? 'Register' : 'Verify'}
          </button>
        ))}
      </div>
      {notice && <p role="status">{notice}</p>}
      {mode === 'verify' && (
        <p className="muted">
          Enter the {CODE_DIGITS}-digit code from your email and the password you registered with.
          No code? Check spam, then use Resend code once the timer allows it.
        </p>
      )}
      <form onSubmit={safeHandler(onError, submit)}>
        {mode === 'fixture' ? (
          <label>
            Fixture token
            <PasswordInput
              autoComplete="off"
              required
              value={fixture}
              onChange={(e) => setFixture(e.target.value)}
            />
          </label>
        ) : (
          <>
            {mode === 'register' && (
              <label>
                Display name
                <input
                  required
                  maxLength={200}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
            )}
            <label>
              Email address
              <input
                type="email"
                required
                placeholder="you@example.com"
                autoComplete="username"
                value={identifier}
                onChange={(e) => {
                  setIdentifier(e.target.value);
                  setNeedsMfa(false);
                  setCode('');
                }}
              />
            </label>
            {mode !== 'reset-request' && (
              <label>
                {mode === 'reset-confirm' ? 'New password' : 'Password'}
                <PasswordInput
                  required
                  minLength={PASSWORD_MIN_LENGTH}
                  maxLength={PASSWORD_MAX_LENGTH}
                  autoComplete={choosingPassword ? 'new-password' : 'current-password'}
                  aria-describedby={choosingPassword ? 'identity-password-rule' : undefined}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
            )}
            {choosingPassword && (
              <p className="field-hint" id="identity-password-rule">
                {PASSWORD_RULE}
              </p>
            )}
            {(mode === 'verify' || mode === 'reset-confirm' || (mode === 'login' && needsMfa)) && (
              <label>
                {mode === 'reset-confirm'
                  ? 'Reset code'
                  : mode === 'verify'
                    ? 'Verification code'
                    : useRecovery
                      ? 'Recovery code'
                      : 'Authenticator code'}
                <input
                  inputMode={useRecovery && mode === 'login' ? 'text' : 'numeric'}
                  autoComplete="one-time-code"
                  pattern={
                    useRecovery && mode === 'login' ? '[A-Za-z2-7 \\-]{12,20}' : CODE_PATTERN
                  }
                  title={
                    useRecovery && mode === 'login'
                      ? undefined
                      : 'Enter the ' + CODE_DIGITS + '-digit code'
                  }
                  placeholder={
                    useRecovery && mode === 'login' ? 'XXXX-XXXX-XXXX' : CODE_DIGITS + ' digits'
                  }
                  required
                  value={code}
                  onChange={(e) =>
                    setCode(
                      useRecovery && mode === 'login' ? e.target.value : cleanCode(e.target.value),
                    )
                  }
                />
              </label>
            )}
            {mode === 'login' && needsMfa && (
              <div className="recovery-help">
                {useRecovery && <p className="muted">{RECOVERY_CODE_HELP}</p>}
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    setUseRecovery(!useRecovery);
                    setCode('');
                  }}
                >
                  {useRecovery
                    ? 'Use my authenticator app instead'
                    : 'Lost your phone? Use a recovery code'}
                </button>
              </div>
            )}
          </>
        )}
        <button className="primary" disabled={busy}>
          {busy
            ? 'Please wait…'
            : mode === 'register'
              ? 'Create account'
              : mode === 'verify'
                ? 'Verify and sign in'
                : mode === 'reset-request'
                  ? 'Request reset code'
                  : mode === 'reset-confirm'
                    ? 'Reset password'
                    : needsMfa
                      ? 'Confirm and sign in'
                      : 'Sign in'}
        </button>
      </form>
      {(mode === 'verify' || mode === 'reset-confirm') && (
        <p>
          <button
            type="button"
            disabled={busy || wait > 0 || !identifier.trim()}
            onClick={safeHandler(onError, resend)}
          >
            {resendLabel(wait)}
          </button>
        </p>
      )}
      {mode === 'login' && (
        <p>
          <button type="button" disabled={busy} onClick={() => change('reset-request')}>
            Forgot password?
          </button>
        </p>
      )}
      {/* Opening a session from a pasted token is a testing aid; the real flow does not offer it. */}
      {!realFlow && (
        <p>
          <button
            type="button"
            disabled={busy}
            onClick={() => change(mode === 'fixture' ? 'login' : 'fixture')}
          >
            {mode === 'fixture' ? 'Back to sign in' : 'Use existing test fixture token'}
          </button>
        </p>
      )}
    </article>
  );
}
export function MfaSetup({
  request,
  busy,
  setBusy,
  onError,
  onConfirmed,
  replacing = false,
  onCancel,
}: {
  request: Request;
  busy: boolean;
  setBusy: (b: boolean) => void;
  onError: (s: string) => void;
  /** `recoveryCodesSaved`: a first set of recovery codes was shown and acknowledged. */
  onConfirmed: (recoveryCodesSaved?: boolean) => void;
  /** Replace an enrolled authenticator instead of adding the first one. */
  replacing?: boolean;
  onCancel?: () => void;
}) {
  const [enrollment, setEnrollment] = useState<MfaEnrollment | null>(null),
    [code, setCode] = useState(''),
    [codes, setCodes] = useState<MfaRecoveryCodes | null>(null),
    [keyNote, setKeyNote] = useState('');
  // On a phone or tablet the authenticator app is on this device, so it is opened, not scanned.
  const appLink =
    enrollment && isHandheld(navigator) ? authenticatorLink(enrollment.otpauthUri) : null;
  async function copyKey(secret: string) {
    try {
      await navigator.clipboard.writeText(secret);
      setKeyNote('Setup key copied. Paste it into your authenticator app.');
    } catch {
      setKeyNote('Copying is not available on this device. Type the key shown below instead.');
    }
  }
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      onError(e instanceof Error ? e.message.replaceAll('_', ' ') : 'Request failed.');
    } finally {
      setBusy(false);
    }
  }
  // A first authenticator comes with recovery codes, so a lost phone never locks the account.
  if (codes)
    return (
      <div className="mfa-setup">
        <h3>Save your recovery codes</h3>
        <p className="muted">
          Your authenticator is set up. These codes are your way back in if you lose or replace your
          phone.
        </p>
        <RecoveryCodeList
          codes={codes}
          request={request}
          onError={onError}
          onDone={() => {
            setCodes(null);
            onConfirmed(true);
          }}
        />
      </div>
    );
  return (
    <div className="mfa-setup">
      <h3>{replacing ? 'Replace your authenticator' : 'Set up your authenticator'}</h3>
      <p className="muted">
        {replacing
          ? 'Scan the new code with the app on your new device. The old authenticator stops working once you confirm; your recovery codes stay valid.'
          : 'Required for primary administrators. Family members, caregivers and recipients can sign in without enrolling MFA. After you confirm, you get 10 recovery codes to keep in case you lose your phone.'}
      </p>
      {!enrollment ? (
        <div className="actions">
          <button
            type="button"
            disabled={busy}
            onClick={safeHandler(onError, () =>
              run(async () => {
                setEnrollment(
                  parseMfaEnrollment(await request('/auth/mfa/enroll', { method: 'POST' })),
                );
                setCode('');
                setKeyNote('');
              }),
            )}
          >
            {replacing ? 'Start replacement' : 'Set up authenticator'}
          </button>
          {onCancel && (
            <button type="button" disabled={busy} onClick={onCancel}>
              Keep current authenticator
            </button>
          )}
        </div>
      ) : (
        <form
          className="group-form"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await request('/auth/mfa/confirm', {
                method: 'POST',
                body: JSON.stringify({ enrollmentId: enrollment.enrollmentId, code }),
              });
              setEnrollment(null);
              setCode('');
              if (replacing) return onConfirmed();
              // The confirmation counts as a fresh second factor, so codes can be issued now.
              let issued: MfaRecoveryCodes | null = null;
              try {
                issued = await readResponse(
                  request,
                  'MfaRecoveryCodes',
                  '/auth/mfa/recovery-codes',
                  {
                    method: 'POST',
                  },
                );
              } catch {
                // Still enabled; Account security offers the codes later.
              }
              if (issued) setCodes(issued);
              else onConfirmed(false);
            });
          }}
        >
          {appLink && (
            <div className="mfa-open">
              <p className="muted">
                Your authenticator app is on this device, so it cannot scan a code shown on this
                screen. Open the app from here, or copy the setup key into it.
              </p>
              <a className="link-action" href={appLink}>
                Open in authenticator app
              </a>
            </div>
          )}
          <AuthenticatorQr
            key={enrollment.enrollmentId}
            uri={enrollment.otpauthUri}
            secret={enrollment.secret}
          />
          <div className="mfa-key-actions">
            <button
              type="button"
              disabled={busy}
              onClick={safeHandler(onError, () => copyKey(enrollment.secret))}
            >
              Copy setup key
            </button>
            {keyNote && (
              <p className="muted" role="status">
                {keyNote}
              </p>
            )}
          </div>
          <details className="mfa-manual">
            <summary>Can’t scan? Enter the setup key manually</summary>
            <p>
              <code className="setup-key">{enrollment.secret}</code>
            </p>
            <p className="muted">Time-based key · 6 digits · 30 seconds</p>
          </details>
          <label>
            6-digit authenticator code
            <input
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              autoComplete="one-time-code"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
          <div className="actions">
            <button className="primary" disabled={busy}>
              Confirm authenticator
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setEnrollment(null);
                setCode('');
                onCancel?.();
              }}
            >
              Cancel setup
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
export function Onboarding({
  request,
  onGroup,
  busy,
  setBusy,
  onError,
  mfaEnabled,
  onMfaConfirmed,
}: {
  request: Request;
  onGroup: (g: { id: string }) => Promise<void>;
  busy: boolean;
  setBusy: (b: boolean) => void;
  onError: (s: string) => void;
  mfaEnabled: boolean;
  onMfaConfirmed: (recoveryCodesSaved?: boolean) => void;
}) {
  const copy = useWording(),
    terms = consentTerms(useDataMode() ?? 'synthetic');
  const [step, setStep] = useState<1 | 2 | 3>(1),
    [group, setGroup] = useState(''),
    [recipient, setRecipient] = useState(''),
    [health, setHealth] = useState<HealthDraft>(unknownHealth),
    [authority, setAuthority] = useState<Authority | ''>(''),
    [consent, setConsent] = useState(false),
    [command, setCommand] = useState<{ key: string; body: string } | null>(null);
  const timezone = 'Asia/Kolkata',
    today = todayIn(timezone),
    locked = busy || !!command,
    setDetail = (patch: Partial<HealthDraft>) => setHealth((h) => ({ ...h, ...patch }));
  // Steps 1 and 2 only move forward; the circle is created by the last step alone.
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (step === 1) {
      if (group.trim() && recipient.trim()) setStep(2);
      else onError('Enter a circle name and a recipient name.');
      return;
    }
    if (step === 2) {
      const problem = healthProblem(health, today);
      if (problem) onError(problem);
      else setStep(3);
      return;
    }
    if (busy || !consent || !authority || !mfaEnabled) return;
    const cmd = command || {
      key: crypto.randomUUID(),
      body: JSON.stringify(creationBody({ group, recipient, timezone, health, authority }, terms)),
    };
    setCommand(cmd);
    setBusy(true);
    try {
      const g = await request('/groups', {
        method: 'POST',
        headers: { 'Idempotency-Key': cmd.key },
        body: cmd.body,
      });
      const created = parseCreatedGroup(g);
      setCommand(null);
      await onGroup(created);
    } catch (e) {
      if (
        e &&
        typeof e === 'object' &&
        'status' in e &&
        [400, 401, 403, 409, 422].includes(Number(e.status))
      )
        setCommand(null);
      if (e && typeof e === 'object' && 'code' in e && e.code === 'CONSENT_REQUIRED') {
        // The page showed a different consent notice than the server uses (for example a tab
        // opened before a deployment). Load the current one and ask for agreement again.
        await loadDataMode();
        setConsent(false);
        onError('The consent notice has been updated. Please read it and agree again.');
        return;
      }
      onError(e instanceof Error ? e.message.replaceAll('_', ' ') : 'Request failed.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="card login onboarding-card">
      <small>CREATE YOUR WORKSPACE</small>
      <h1>Create a care circle</h1>
      {!mfaEnabled ? (
        <>
          <p>
            As the creator, you will be the primary administrator. Complete authenticator setup to
            continue.
          </p>
          <MfaSetup
            request={request}
            busy={busy}
            setBusy={setBusy}
            onError={onError}
            onConfirmed={onMfaConfirmed}
          />
        </>
      ) : (
        <>
          <p className="mfa-ready">✓ Authenticator configured</p>
          <form onSubmit={safeHandler(onError, submit)}>
            <p className="onboarding-step" aria-live="polite">
              Step {step} of 3 ·{' '}
              {step === 1
                ? 'Circle and recipient'
                : step === 2
                  ? 'Health details (optional)'
                  : 'Consent'}
            </p>
            {step === 1 && (
              <>
                <label>
                  {copy.circleName}
                  <input
                    required
                    maxLength={200}
                    disabled={locked}
                    value={group}
                    onChange={(e) => setGroup(e.target.value)}
                  />
                </label>
                <label>
                  {copy.recipientName}
                  <input
                    required
                    maxLength={200}
                    disabled={locked}
                    value={recipient}
                    onChange={(e) => setRecipient(e.target.value)}
                  />
                </label>
                <div className="onboarding-actions">
                  <button className="primary" disabled={locked}>
                    Next
                  </button>
                </div>
              </>
            )}
            {step === 2 && (
              <>
                <p className="muted">{copy.healthStepHint}</p>
                <label>
                  {copy.dob}
                  <input
                    type="date"
                    min={earliestDob(today)}
                    max={today}
                    disabled={locked}
                    value={health.dob}
                    onChange={(e) => setDetail({ dob: e.target.value })}
                  />
                </label>
                <label>
                  Gender
                  <select
                    disabled={locked}
                    value={health.gender}
                    onChange={(e) => setDetail({ gender: e.target.value })}
                  >
                    <option value="UNKNOWN">Unknown / not recorded</option>
                    <option value="FEMALE">Female</option>
                    <option value="MALE">Male</option>
                    <option value="OTHER">Other</option>
                  </select>
                </label>
                <label>
                  Blood group
                  <select
                    disabled={locked}
                    value={health.bloodGroup}
                    onChange={(e) => setDetail({ bloodGroup: e.target.value })}
                  >
                    {['UNKNOWN', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((x) => (
                      <option key={x} value={x}>
                        {x === 'UNKNOWN' ? 'Unknown / not recorded' : x}
                      </option>
                    ))}
                  </select>
                </label>
                <HealthList
                  title="Allergies"
                  kind="allergy"
                  mode={health.allergyMode}
                  setMode={(v) => setDetail({ allergyMode: v })}
                  value={health.allergies}
                  setValue={(v) => setDetail({ allergies: v })}
                  disabled={locked}
                />
                <HealthList
                  title="Conditions"
                  kind="condition"
                  mode={health.conditionMode}
                  setMode={(v) => setDetail({ conditionMode: v })}
                  value={health.conditions}
                  setValue={(v) => setDetail({ conditions: v })}
                  disabled={locked}
                />
                <div className="onboarding-actions">
                  <button type="button" disabled={locked} onClick={() => setStep(1)}>
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => {
                      setHealth(unknownHealth);
                      setStep(3);
                    }}
                  >
                    Skip for now
                  </button>
                  <button className="primary" disabled={locked}>
                    Next
                  </button>
                </div>
              </>
            )}
            {step === 3 && (
              <>
                <p className="muted">{copy.consentNotice}</p>
                <fieldset disabled={locked}>
                  <legend>Who is giving consent?</legend>
                  {authorityChoices.map((choice) => (
                    <label className="check" key={choice.value}>
                      <input
                        type="radio"
                        name="consent-authority"
                        required
                        value={choice.value}
                        checked={authority === choice.value}
                        onChange={() => setAuthority(choice.value)}
                      />
                      <span>{choice.label}</span>
                    </label>
                  ))}
                </fieldset>
                <label className="check">
                  <input
                    type="checkbox"
                    required
                    checked={consent}
                    disabled={locked}
                    onChange={(e) => setConsent(e.target.checked)}
                  />
                  <span>{copy.consentConfirm}</span>
                </label>
                <div className="onboarding-actions">
                  <button type="button" disabled={locked} onClick={() => setStep(2)}>
                    Back
                  </button>
                  <button className="primary" disabled={busy || !consent || !authority}>
                    {command ? 'Retry same creation request' : 'Create care circle'}
                  </button>
                </div>
              </>
            )}
          </form>
        </>
      )}
      <p className="muted">{copy.consentFootnote}</p>
    </article>
  );
}
