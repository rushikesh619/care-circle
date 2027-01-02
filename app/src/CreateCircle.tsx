// Creating a care circle in three steps: circle and recipient, optional health details,
// consent. The creator becomes its administrator, so an account without two-step sign-in sets
// that up first. Only the last step sends anything; the rules for what it sends are in
// onboarding-rules.mts.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { AuthenticatorSetup } from './AuthenticatorSetup';
import { HealthList } from './Groups';
import { loadDataMode, useDataMode, useWording } from './app-mode-store';
import { consentTerms } from './app-mode.mts';
import { parseCreatedGroup } from './auth-types';
import {
  CREATION_STEPS,
  authorityChoices,
  circleProblem,
  creationBody,
  healthProblem,
  noticeSentences,
  unknownHealth,
  type Authority,
  type HealthDraft,
} from './onboarding-rules.mts';
import { safeHandler } from './safe-handler';
import { earliestDob, todayIn } from './sos-rules.mts';
import { Stepper } from './ui/Stepper';

type Request = (path: string, options?: RequestInit) => Promise<unknown>;

export function CreateCircle({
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
    terms = consentTerms(useDataMode() ?? 'synthetic'),
    noticeTitle = useId();
  const [step, setStep] = useState<1 | 2 | 3>(1),
    [group, setGroup] = useState(''),
    [recipient, setRecipient] = useState(''),
    [health, setHealth] = useState<HealthDraft>(unknownHealth),
    [authority, setAuthority] = useState<Authority | ''>(''),
    [consent, setConsent] = useState(false),
    [problem, setProblem] = useState(''),
    [command, setCommand] = useState<{ key: string; body: string } | null>(null);
  const timezone = 'Asia/Kolkata',
    today = todayIn(timezone),
    locked = busy || !!command,
    setDetail = (patch: Partial<HealthDraft>) => setHealth((h) => ({ ...h, ...patch }));
  // Each step starts at its title, for a keyboard and for a screen reader; the first step is
  // left alone so that opening the form does not pull focus away from where the person was.
  const title = useRef<HTMLHeadingElement>(null),
    shown = useRef(0);
  useEffect(() => {
    if (shown.current && shown.current !== step) title.current?.focus();
    shown.current = step;
  }, [step]);
  function go(to: 1 | 2 | 3) {
    setProblem('');
    setStep(to);
  }
  // Steps 1 and 2 only move forward; the circle is created by the last step alone.
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (step === 1) {
      const wrong = circleProblem(group, recipient);
      if (wrong) setProblem(wrong);
      else go(2);
      return;
    }
    if (step === 2) {
      const wrong = healthProblem(health, today);
      if (wrong) setProblem(wrong);
      else go(3);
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
  if (!mfaEnabled)
    return (
      <article className="card login onboarding-card">
        <h1>Create a care circle</h1>
        <p>
          You will be this circle’s administrator. An administrator’s account is protected by a
          second sign-in step, so that comes first. It takes a few minutes, once.
        </p>
        <AuthenticatorSetup
          request={request}
          busy={busy}
          setBusy={setBusy}
          onError={onError}
          onConfirmed={onMfaConfirmed}
        />
        <p className="muted">{copy.consentFootnote}</p>
      </article>
    );
  return (
    <article className="card login onboarding-card">
      <h1>Create a care circle</h1>
      <form onSubmit={safeHandler(onError, submit)}>
        <Stepper
          label="Create a care circle"
          steps={CREATION_STEPS.map((s) => s.name)}
          current={step - 1}
        />
        {/* The step count is read out with the title; the progress line shows it to the eye. */}
        <h2 className="onboarding-step" ref={title} tabIndex={-1}>
          <span className="visually-hidden">{'Step ' + step + ' of 3 · '}</span>
          {CREATION_STEPS[step - 1].title}
        </h2>
        {step === 1 && (
          <>
            <p className="muted">
              A care circle is for one person’s care. You can change both names later.
            </p>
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
          </>
        )}
        {step === 3 && (
          <>
            <section className="consent-panel" aria-labelledby={noticeTitle}>
              <h3 id={noticeTitle}>What you are agreeing to</h3>
              <ul>
                {noticeSentences(copy.consentNotice).map((sentence) => (
                  <li key={sentence}>{sentence}</li>
                ))}
              </ul>
              <p className="consent-version">
                {copy.consentVersionLabel} {terms.noticeVersion}
              </p>
            </section>
            <fieldset className="segmented segmented-stack" disabled={locked}>
              <legend>Who is giving consent?</legend>
              {authorityChoices.map((choice) => (
                <label
                  key={choice.value}
                  className={authority === choice.value ? 'segment selected' : 'segment'}
                >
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
            <label className="check consent-check">
              <input
                type="checkbox"
                required
                checked={consent}
                disabled={locked}
                onChange={(e) => setConsent(e.target.checked)}
              />
              <span>{copy.consentConfirm}</span>
            </label>
          </>
        )}
        {problem && (
          <p className="form-problem" role="alert">
            {problem}
          </p>
        )}
        <div className="onboarding-actions">
          {step > 1 && (
            <button type="button" disabled={locked} onClick={() => go(step === 3 ? 2 : 1)}>
              Back
            </button>
          )}
          {step === 2 && (
            <button
              type="button"
              disabled={locked}
              onClick={() => {
                setHealth(unknownHealth);
                go(3);
              }}
            >
              Skip for now
            </button>
          )}
          {step < 3 ? (
            <button className="primary" disabled={locked}>
              Next
            </button>
          ) : (
            <button className="primary" disabled={busy || !consent || !authority}>
              {command ? 'Retry same creation request' : 'Create care circle'}
            </button>
          )}
        </div>
      </form>
      <p className="muted">{copy.consentFootnote}</p>
    </article>
  );
}
