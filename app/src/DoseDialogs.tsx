// The two small forms of a dose: recording it as taken or skipped (online, or saved on the
// device while offline), and correcting a dose that was already recorded. Each sends what the
// browser pop-ups and the inline form sent before.
import { useId, useState } from 'react';
import type { Dose, Member } from './api-types';
import type { RequestBody } from './api-response';
import { dateInput, instant } from './care-common';
import { DateTime12 } from './DateTime12';
import type { DoseAck } from './dose-queue-rules.mts';
import { dayBounds, localDay, whenProblem } from './date-limits.mts';
import { buildAck, clockIn, recordingNeeds, recordingProblem } from './medication-rules.mts';
import { FormDialog } from './ui/FormDialog';

/** Shown before every dose is recorded: the record is of something done, not an instruction. */
export const RECORD_NOTICE =
  'Record only an action that already happened. This does not confirm whether another person ' +
  'administered a dose.';

export function RecordDoseDialog({
  dose,
  next,
  me,
  members,
  zone,
  disabled,
  onError,
  record,
  close,
}: {
  dose: Dose;
  next: 'TAKEN' | 'SKIPPED';
  me: string;
  members: readonly Member[];
  /** The care circle's time zone, for the dose time shown. */
  zone: string;
  disabled: boolean;
  onError: (message: string) => void;
  /** Sends the record, or saves it on the device; resolves true once that is done. */
  record: (ack: DoseAck) => Promise<boolean>;
  close: () => void;
}) {
  const [skipReason, setSkipReason] = useState(''),
    [lateReason, setLateReason] = useState(''),
    [claimAcknowledged, setClaimAcknowledged] = useState(false);
  // Read from the newest copy of the dose, so a member who steps in while this is open is asked
  // about as well.
  const needs = recordingNeeds(dose, next, me, Date.now());
  const claimer = needs.claimedBy
      ? members.find((m) => m.userId === needs.claimedBy)?.name || 'Another member'
      : '',
    time = clockIn(dose.scheduledAt, zone);
  function send() {
    const input = { skipReason, lateReason, claimAcknowledged },
      problem = recordingProblem(needs, input);
    if (problem) {
      onError(problem);
      return Promise.resolve(false);
    }
    return record(buildAck(next, needs, input, new Date().toISOString()));
  }
  return (
    <FormDialog
      heading={next === 'TAKEN' ? 'Record dose as taken' : 'Record dose as skipped'}
      dirty={!!skipReason || !!lateReason || claimAcknowledged}
      close={close}
      send={send}
      confirmLabel={next === 'TAKEN' ? 'Confirm taken' : 'Confirm skipped'}
      disabled={disabled}
      onError={onError}
    >
      <p className="dialog-subject">
        <strong>{dose.medicationName}</strong>
        <span>
          {' '}
          · {dose.dosage}
          {time && ' · ' + time}
        </span>
      </p>
      <p className="dialog-notice">{RECORD_NOTICE}</p>
      {needs.skipReason && (
        <label>
          Reason for skipping
          <textarea
            required
            maxLength={500}
            rows={2}
            value={skipReason}
            onChange={(e) => setSkipReason(e.target.value)}
          />
        </label>
      )}
      {needs.lateReason && (
        <label>
          Reason for recording late
          <textarea
            required
            maxLength={500}
            rows={2}
            value={lateReason}
            onChange={(e) => setLateReason(e.target.value)}
          />
        </label>
      )}
      {needs.claimedBy && (
        <label className="inline-check">
          <input
            type="checkbox"
            required
            checked={claimAcknowledged}
            onChange={(e) => setClaimAcknowledged(e.target.checked)}
          />
          {claimer} said they would give this dose. I confirm this already happened.
        </label>
      )}
    </FormDialog>
  );
}

const outcomes = { TAKEN: 'Taken', SKIPPED: 'Skipped' } as const;
type Outcome = keyof typeof outcomes;

export function CorrectDoseDialog({
  dose,
  disabled,
  onError,
  correct,
  close,
}: {
  dose: Dose;
  disabled: boolean;
  onError: (message: string) => void;
  /** Sends the correction; resolves true once the server confirmed it. */
  correct: (body: RequestBody) => Promise<boolean>;
  close: () => void;
}) {
  const ids = useId();
  const was: Outcome = dose.status === 'SKIPPED' ? 'SKIPPED' : 'TAKEN',
    actedBefore = dateInput(dose.actedAt);
  const [status, setStatus] = useState<Outcome>(was),
    [acted, setActed] = useState(actedBefore),
    [skipReason, setSkipReason] = useState(dose.skipReason || ''),
    [reason, setReason] = useState('');
  function send() {
    if (!acted || Number.isNaN(Date.parse(acted))) {
      onError('Choose the date and time it actually happened.');
      return Promise.resolve(false);
    }
    // It already happened, so it cannot be timed after now.
    const early = whenProblem('todayOrPast', acted, new Date(), actedBefore);
    if (early) {
      onError(early);
      return Promise.resolve(false);
    }
    return correct({
      status,
      actedAt: instant(acted),
      reason: reason.trim(),
      ...(status === 'SKIPPED' ? { skipReason: skipReason.trim() } : {}),
    });
  }
  return (
    <FormDialog
      heading="Correct dose record"
      dirty={
        status !== was ||
        acted !== actedBefore ||
        skipReason !== (dose.skipReason || '') ||
        !!reason
      }
      close={close}
      send={send}
      confirmLabel="Save correction"
      disabled={disabled}
      onError={onError}
    >
      <p className="dialog-subject">
        <strong>{dose.medicationName}</strong>
        <span> · {dose.dosage}</span>
      </p>
      <p className="muted">
        The earlier record is kept in the history with the reason you give here.
      </p>
      <fieldset className="segmented">
        <legend>What happened</legend>
        {(['TAKEN', 'SKIPPED'] as const).map((value) => (
          <label key={value} className={status === value ? 'segment selected' : 'segment'}>
            <input
              type="radio"
              name={ids + 'status'}
              value={value}
              checked={status === value}
              onChange={() => setStatus(value)}
            />
            {outcomes[value]}
          </label>
        ))}
      </fieldset>
      <DateTime12
        label="When it actually happened (your device timezone)"
        required
        {...dayBounds('todayOrPast', localDay(new Date()))}
        value={acted}
        onChange={setActed}
      />
      {status === 'SKIPPED' && (
        <label>
          Reason for skipping
          <textarea
            required
            maxLength={500}
            rows={2}
            value={skipReason}
            onChange={(e) => setSkipReason(e.target.value)}
          />
        </label>
      )}
      <label>
        Reason for the correction
        <textarea
          required
          maxLength={500}
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
    </FormDialog>
  );
}
