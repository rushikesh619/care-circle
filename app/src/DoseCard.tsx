// One dose of the day: when, which medicine, how much, and what is known about it. The page
// passes the buttons that apply; the card itself only shows.
import { useId, type ReactNode } from 'react';
import type { Dose, Member, PlannedDose } from './api-types';
import { overlayLabel, reviewReason, type QueuedDose } from './dose-queue-rules.mts';
import { enumLabel } from './list-query.mts';
import { clockIn, doseInstant, doseState, todayIn } from './medication-rules.mts';

/** Overlay for a dose with a queued offline action: intended status, last confirmed, review link. */
function PendingDose({ q, d, onReview }: { q: QueuedDose; d: Dose; onReview?: () => void }) {
  return (
    <div className={'pending-sync' + (q.state === 'NEEDS_REVIEW' ? ' needs-review' : '')}>
      <p className="status" role="status">
        {overlayLabel(q)}
      </p>
      <p>
        Last confirmed: {enumLabel(d.status)}
        {q.state === 'NEEDS_REVIEW' ? ' · ' + reviewReason(q.reason) : ''}
      </p>
      {onReview && (
        <button type="button" className="link-button" onClick={onReview}>
          Review in Sync
        </button>
      )}
    </div>
  );
}

/** A dose of a later day that is not created yet: it can be seen, not recorded. */
export function PlannedDoseCard({ d, zone }: { d: PlannedDose; zone: string }) {
  const headingId = useId();
  return (
    <article className="card dose-card" aria-labelledby={headingId}>
      <div className="dose-head">
        <p className="dose-time">{clockIn(d.scheduledAt, zone) || 'No time'}</p>
        <div className="dose-title">
          <h4 id={headingId}>{d.medicationName}</h4>
          <p className="dose-what">{d.dosage}</p>
        </div>
        <span className="status tone-neutral">Planned</span>
      </div>
      <p className="dose-instructions">{d.instructions}</p>
    </article>
  );
}

type Props = {
  d: Dose;
  /** The care circle's time zone: every time on the card is on its clock. */
  zone: string;
  members: readonly Member[];
  me: string;
  fmt: (v: unknown) => string;
  /** An offline action for this dose that waits to be sent or needs review. */
  queued?: QueuedDose | null;
  onReview?: () => void;
  /** This is the dose to give next. */
  next?: boolean;
  /** An offline copy: the status is what the server last confirmed, nothing newer. */
  offline?: boolean;
  /** An action was just confirmed and the refreshed dose has not arrived. */
  settling?: boolean;
  /** The buttons for this dose, if any apply. */
  children?: ReactNode;
};

export function DoseCard({
  d,
  zone,
  members,
  me,
  fmt,
  queued,
  onReview,
  next = false,
  offline = false,
  settling = false,
  children,
}: Props) {
  const headingId = useId();
  const now = Date.now(),
    state = doseState(d, now),
    time = clockIn(doseInstant(d), zone),
    recorded = d.status === 'TAKEN' || d.status === 'SKIPPED',
    open = d.status === 'SCHEDULED' || d.status === 'MISSED',
    claim = open && d.claim && Date.parse(d.claim.expiresAt) > now ? d.claim : null;
  const nameOf = (id?: string) => (id ? members.find((m) => m.userId === id)?.name : undefined);
  // A dose recorded on another day than it was due shows the date as well as the time.
  const sameDay =
      !d.actedAt ||
      !d.scheduledAt ||
      todayIn(zone, new Date(d.actedAt)) === todayIn(zone, new Date(d.scheduledAt)),
    actedText = d.actedAt ? (sameDay ? clockIn(d.actedAt, zone) : fmt(d.actedAt)) : '',
    actor = nameOf(d.actedBy);
  return (
    <article
      className={
        'card dose-card' +
        (next ? ' dose-next' : '') +
        (d.status === 'MISSED' ? ' dose-missed' : '') +
        (d.status === 'CANCELLED' ? ' dose-cancelled' : '')
      }
      aria-labelledby={headingId}
    >
      <div className="dose-head">
        <p className="dose-time">
          {time || 'No time'}
          {d.doseType === 'PRN' && <span className="dose-kind">As needed</span>}
        </p>
        <div className="dose-title">
          <h4 id={headingId}>{d.medicationName}</h4>
          <p className="dose-what">{d.dosage}</p>
        </div>
        {!queued &&
          (offline ? (
            <span className="status">Last confirmed: {enumLabel(d.status)}</span>
          ) : (
            <span className={'status tone-' + state.tone}>{state.label}</span>
          ))}
      </div>
      {next && !queued && !offline && <p className="dose-next-note">Next dose to give</p>}
      {d.instructions && <p className="dose-instructions">{d.instructions}</p>}
      {queued && <PendingDose q={queued} d={d} onReview={onReview} />}
      {state.hint && <p className="muted">{state.hint}</p>}
      {recorded && actedText && (
        <p className="dose-result">
          {state.label} at {actedText}
          {actor && ' · ' + actor}
        </p>
      )}
      {d.skipReason && <p>Reason: {d.skipReason}</p>}
      {d.lateReason && <p>Recorded late: {d.lateReason}</p>}
      {claim && (
        <p className="dose-claim">
          {claim.userId === me
            ? 'You said you will give this'
            : (nameOf(claim.userId) || 'A member') + ' will give this'}{' '}
          · until {clockIn(claim.expiresAt, zone)}
        </p>
      )}
      {settling && (
        <p className="muted" role="status">
          Saved. Updating this dose…
        </p>
      )}
      {children && <div className="actions dose-actions">{children}</div>}
    </article>
  );
}
