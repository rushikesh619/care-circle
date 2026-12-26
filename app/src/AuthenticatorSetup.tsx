// Setting up two-step sign-in with an authenticator app. A first setup opens with two ways
// through it: one screen for people who already use such an app, and four guided steps for
// people who have never seen one. Replacing an authenticator goes straight to the one screen.
// The server issues the setup key and checks the code; the rules are in
// authenticator-setup-rules.mts.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AuthenticatorQr } from './AuthenticatorQr';
import { RecoveryCodeList } from './RecoveryCodeList';
import { useWording } from './app-mode-store';
import { readResponse } from './api-response';
import type { MfaRecoveryCodes } from './api-types';
import { parseMfaEnrollment, type MfaEnrollment } from './auth-types';
import {
  SETUP_EXPIRED,
  authenticatorLink,
  confirmProblem,
  enrollmentExpired,
  guidedStepIndex,
  guidedSteps,
  isHandheld,
  needsNewEnrollment,
  storeLinks,
  type SetupProblem,
  type SetupStage,
} from './authenticator-setup-rules.mts';
import { CODE_DIGITS, cleanCode } from './identity-code-rules.mts';
import { CodeField } from './ui/CodeField';
import { Field } from './ui/Field';
import { OptionCard } from './ui/OptionCard';
import { Stepper } from './ui/Stepper';

type Request = (path: string, options?: RequestInit) => Promise<unknown>;
/** A setup key with the moment it was issued; the server accepts its code for ten minutes. */
type Issued = MfaEnrollment & { issuedAt: number };

const errorCode = (e: unknown): unknown =>
  e && typeof e === 'object' && 'code' in e ? e.code : e instanceof Error ? e.message : null;

export function AuthenticatorSetup({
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
  const product = useWording().productName;
  const [stage, setStage] = useState<SetupStage>('choose'),
    [guided, setGuided] = useState(false),
    [enrollment, setEnrollment] = useState<Issued | null>(null),
    [code, setCode] = useState(''),
    [codes, setCodes] = useState<MfaRecoveryCodes | null>(null),
    [keyNote, setKeyNote] = useState(''),
    [problem, setProblem] = useState<SetupProblem | null>(null);
  // Each screen starts at its title, for a keyboard and for a screen reader; the first screen
  // is left alone so that opening Settings does not move the page.
  const title = useRef<HTMLHeadingElement>(null),
    shown = useRef('');
  const screen = codes ? 'codes' : stage;
  useEffect(() => {
    if (shown.current && shown.current !== screen) title.current?.focus();
    shown.current = screen;
  }, [screen]);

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
  /** Asks the server for a setup key; any earlier one stops working. */
  async function issue() {
    const issued = parseMfaEnrollment(await request('/auth/mfa/enroll', { method: 'POST' }));
    setEnrollment({ ...issued, issuedAt: Date.now() });
    setKeyNote('');
  }
  /** Moves to a screen, asking for a setup key first where that screen shows one. */
  async function open(to: SetupStage, path = guided) {
    if (needsNewEnrollment(to, stage, enrollment?.issuedAt ?? null, Date.now())) await issue();
    setGuided(path);
    setCode('');
    setProblem(null);
    setStage(to);
  }
  // `run` reports every failure itself, so the buttons need no further guard.
  const go =
    (to: SetupStage, path = guided) =>
    () =>
      void run(() => open(to, path));
  function leave() {
    setEnrollment(null);
    setCode('');
    setProblem(null);
    setKeyNote('');
    setStage('choose');
  }
  async function copyKey(secret: string) {
    try {
      await navigator.clipboard.writeText(secret);
      setKeyNote('Setup key copied. Paste it into your authenticator app.');
    } catch {
      setKeyNote('Copying is not available on this device. Type the key shown below instead.');
    }
  }
  async function confirm(issued: Issued) {
    setProblem(null);
    // A key the server has already dropped is not sent: its code can only be refused.
    if (enrollmentExpired(issued.issuedAt, Date.now())) return setProblem(SETUP_EXPIRED);
    try {
      await request('/auth/mfa/confirm', {
        method: 'POST',
        body: JSON.stringify({ enrollmentId: issued.enrollmentId, code }),
      });
    } catch (e) {
      const refused = confirmProblem(errorCode(e));
      if (!refused) throw e;
      setCode('');
      return setProblem(refused);
    }
    setEnrollment(null);
    setCode('');
    if (replacing) {
      setStage('choose');
      return onConfirmed();
    }
    // The confirmation counts as a fresh second factor, so codes can be issued now.
    let issuedCodes: MfaRecoveryCodes | null = null;
    try {
      issuedCodes = await readResponse(request, 'MfaRecoveryCodes', '/auth/mfa/recovery-codes', {
        method: 'POST',
      });
    } catch {
      // Still enabled; Account security offers the codes later.
    }
    if (issuedCodes) setCodes(issuedCodes);
    else onConfirmed(false);
  }

  const stepper = (at: SetupStage | 'codes') =>
    guided && (
      <Stepper
        label="Authenticator setup"
        steps={guidedSteps(product)}
        current={guidedStepIndex(at)}
      />
    );
  const heading = (text: string) => (
    <h3 ref={title} tabIndex={-1}>
      {text}
    </h3>
  );

  // A first authenticator comes with recovery codes, so a lost phone never locks the account.
  if (codes)
    return (
      <div className="mfa-setup">
        {stepper('codes')}
        {heading('Save your recovery codes')}
        <p>
          Your authenticator is set up. If you lose or change your phone, one of these codes gets
          you back in.
        </p>
        <RecoveryCodeList
          codes={codes}
          request={request}
          onError={onError}
          onDone={() => {
            setCodes(null);
            setStage('choose');
            onConfirmed(true);
          }}
        />
      </div>
    );

  if (stage === 'choose' && replacing)
    return (
      <div className="mfa-setup">
        {heading('Replace your authenticator')}
        <p className="muted">
          Add {product} to the authenticator app on your new device. The old authenticator stops
          working once you confirm; your recovery codes stay valid.
        </p>
        <div className="actions">
          <button type="button" disabled={busy} onClick={go('quick', false)}>
            Start replacement
          </button>
          {onCancel && (
            <button type="button" disabled={busy} onClick={onCancel}>
              Keep current authenticator
            </button>
          )}
        </div>
      </div>
    );

  if (stage === 'choose')
    return (
      <div className="mfa-setup">
        {heading('Add a second step to your sign-in')}
        <p>
          An authenticator app on your phone shows a new 6-digit code every 30 seconds. {product}{' '}
          asks for that code when you sign in, so a stolen password alone cannot open your family’s
          records.
        </p>
        <p className="muted">
          After setup you get 10 recovery codes to keep, in case you lose your phone.
        </p>
        <div className="option-cards">
          <OptionCard
            icon="check"
            title="I already use an authenticator app"
            detail={'Add ' + product + ' to it and type its code. One screen.'}
            disabled={busy}
            onClick={go('quick', false)}
          />
          <OptionCard
            icon="help"
            title="I’m new to this, show me how"
            detail="Four short steps, starting with a free app for your phone."
            disabled={busy}
            onClick={go('app', true)}
          />
        </div>
      </div>
    );

  if (stage === 'app')
    return (
      <div className="mfa-setup">
        {stepper('app')}
        {heading('Get an authenticator app')}
        <p>
          It is a free app for your phone. Either of these works. If one of them is already on your
          phone, use that one.
        </p>
        <StoreLinks />
        <div className="actions">
          <button type="button" className="primary" disabled={busy} onClick={go('add')}>
            I’ve installed it
          </button>
          <button type="button" disabled={busy} onClick={leave}>
            Back
          </button>
        </div>
        <button type="button" className="link-button" disabled={busy} onClick={go('quick', false)}>
          I already use an authenticator app
        </button>
      </div>
    );

  // Every screen below shows or uses the setup key.
  if (!enrollment) return null;
  // On a phone or tablet the authenticator app is on this device, so it is opened, not scanned.
  const handheld = isHandheld(navigator),
    appLink = handheld ? authenticatorLink(enrollment.otpauthUri) : null;
  const key = (
    <SetupKey
      enrollment={enrollment}
      appLink={appLink}
      handheld={handheld}
      steps={stage === 'add'}
      product={product}
      busy={busy}
      note={keyNote}
      onCopy={() => void copyKey(enrollment.secret)}
    />
  );
  const expired = problem?.at === 'expired' && (
    <div className="form-problem" role="alert">
      <p>{problem.text}</p>
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          void run(async () => {
            await issue();
            setCode('');
            setProblem(null);
            setStage(guided ? 'add' : 'quick');
          })
        }
      >
        Start again with a new key
      </button>
    </div>
  );
  const codeForm = (back: ReactNode) => (
    <form
      className="mfa-code-form"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void run(() => confirm(enrollment));
      }}
    >
      {problem?.at === 'form' && (
        <p className="form-problem" role="alert">
          {problem.text}
        </p>
      )}
      <Field
        label="6-digit authenticator code"
        hint="The code changes every 30 seconds. Type the one showing now."
        problem={problem?.at === 'code' ? problem.text : undefined}
      >
        {(control) => (
          <CodeField
            {...control}
            digits={CODE_DIGITS}
            required
            value={code}
            onChange={(e) => {
              setCode(cleanCode(e.target.value));
              if (problem?.at === 'code') setProblem(null);
            }}
          />
        )}
      </Field>
      <div className="actions">
        <button className="primary" disabled={busy || problem?.at === 'expired'}>
          Confirm authenticator
        </button>
        {back}
      </div>
    </form>
  );

  if (stage === 'add')
    return (
      <div className="mfa-setup">
        {stepper('add')}
        {heading('Add ' + product + ' to the app')}
        {key}
        <div className="actions">
          <button type="button" className="primary" disabled={busy} onClick={go('code')}>
            Next: type the code
          </button>
          <button type="button" disabled={busy} onClick={go('app')}>
            Back
          </button>
        </div>
      </div>
    );

  if (stage === 'code')
    return (
      <div className="mfa-setup">
        {stepper('code')}
        {heading('Type the code from the app')}
        <p>
          The app now shows a 6-digit code for {product}. If the code is refused, wait for the next
          one.
        </p>
        {expired}
        {codeForm(
          <button type="button" disabled={busy} onClick={go('add')}>
            Back
          </button>,
        )}
      </div>
    );

  return (
    <div className="mfa-setup">
      {heading(
        replacing ? 'Replace your authenticator' : 'Add ' + product + ' to your authenticator app',
      )}
      {expired}
      {problem?.at !== 'expired' && key}
      {codeForm(
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            leave();
            onCancel?.();
          }}
        >
          Cancel setup
        </button>,
      )}
      {!replacing && (
        <button type="button" className="link-button" disabled={busy} onClick={go('app', true)}>
          New to this? Show me how
        </button>
      )}
    </div>
  );
}

/** The store pages of the two apps the guide names, for the device in hand. */
function StoreLinks() {
  const links = storeLinks(navigator),
    onPhone = isHandheld(navigator);
  return (
    <>
      <ul className="store-links">
        {links.map((link) => (
          <li key={link.href}>
            <a className="link-action" href={link.href} target="_blank" rel="noopener noreferrer">
              {link.label}
            </a>
          </li>
        ))}
      </ul>
      <p className="muted">
        {onPhone
          ? 'The store opens in a new tab. Install the app, then come back to this page.'
          : 'Install the app on your phone, not on this computer: open the store on your phone ' +
            'and search for the app’s name. Then come back to this page.'}
      </p>
    </>
  );
}

/**
 * The setup key in every form an app can take it: a link that opens the app on this device,
 * a QR code for an app on another device, and the key itself to copy or type. With `steps`
 * it also says, one step at a time, what to do in the app.
 */
function SetupKey({
  enrollment,
  appLink,
  handheld,
  steps,
  product,
  busy,
  note,
  onCopy,
}: {
  enrollment: MfaEnrollment;
  appLink: string | null;
  handheld: boolean;
  steps: boolean;
  product: string;
  busy: boolean;
  note: string;
  onCopy: () => void;
}) {
  const qr = (
    <AuthenticatorQr
      key={enrollment.enrollmentId}
      uri={enrollment.otpauthUri}
      secret={enrollment.secret}
      caption={!steps && !handheld}
    />
  );
  const copy = (
    <div className={handheld ? 'mfa-key-actions mfa-key-actions-start' : 'mfa-key-actions'}>
      <button type="button" disabled={busy} onClick={onCopy}>
        Copy setup key
      </button>
      {note && (
        <p className="muted" role="status">
          {note}
        </p>
      )}
    </div>
  );
  const typed = (
    <>
      <p>
        <code className="setup-key">{enrollment.secret}</code>
      </p>
      <p className="muted">Time-based key · 6 digits · 30 seconds</p>
    </>
  );
  if (handheld)
    return (
      <>
        {appLink && (
          <div className="mfa-open">
            <p className="muted">
              Your authenticator app is on this device, so it cannot scan a code shown on this
              screen. Open the app from here, or copy the setup key into it.
            </p>
            <a className="link-action" href={appLink}>
              Open in authenticator app
            </a>
            {steps && (
              <p className="muted">
                The app opens and adds {product}. Then come back to this page.
              </p>
            )}
          </div>
        )}
        {steps && (
          <>
            <p className="setup-steps-title">Nothing opened? Add it by hand:</p>
            <ol className="setup-steps">
              <li>Press “Copy setup key” below.</li>
              <li>Open your authenticator app and tap +.</li>
              <li>
                Choose to enter a setup key. Some apps call it “Enter a setup key”, others “enter
                code manually”.
              </li>
              <li>Paste the key, name the account {product}, leave it as time-based, and save.</li>
            </ol>
          </>
        )}
        {copy}
        <details className="mfa-manual">
          <summary>Show the setup key to type it</summary>
          {typed}
        </details>
        <details className="mfa-manual">
          <summary>Authenticator on another device? Show the QR code</summary>
          {qr}
        </details>
      </>
    );
  return (
    <>
      {steps && (
        <ol className="setup-steps">
          <li>Open the authenticator app on your phone.</li>
          <li>Tap + and choose to scan a QR code.</li>
          <li>Point the phone’s camera at the code below. {product} appears in the app.</li>
        </ol>
      )}
      {qr}
      {copy}
      <details className="mfa-manual">
        <summary>Can’t scan? Enter the setup key manually</summary>
        {typed}
      </details>
    </>
  );
}
