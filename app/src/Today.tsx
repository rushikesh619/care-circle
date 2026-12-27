// The Today page (Overview, UI/UX step 21): what needs somebody, today's medicines and the next
// handovers; under the emergency details, the way to the Vault and the Team. Everything is read from the records the
// workspace has already loaded; the rules and the wording are in today-rules.mts.
import { useId, useState } from 'react';
import type { Dose, Task } from './api-types';
import { run, useSettling, type CareProps } from './care-common';
import { RecordDoseDialog } from './DoseDialogs';
import { entryForDose, type DoseAck, type QueuedDose } from './dose-queue-rules.mts';
import { dayProgress } from './medication-rules.mts';
import {
  attention,
  comingDoses,
  counted,
  nextHandovers,
  type DoseLine,
  type TodayTarget,
} from './today-rules.mts';
import { Icon } from './ui/Icon';

type Recording = { id: string; next: 'TAKEN' | 'SKIPPED' };

export function Today({
  p,
  tasks,
  doses,
  waitingRequests,
  online,
  locked,
  queue,
  onOpen,
  onNewHandover,
}: {
  p: CareProps;
  /** The open handovers and today's doses of the loaded records. */
  tasks: readonly Task[];
  doses: readonly Dose[];
  /** Join requests waiting for the administrator; 0 for everybody else. */
  waitingRequests: number;
  online: boolean;
  /** True while a save runs or a change waits in Sync: the page's links wait, like the menu. */
  locked: boolean;
  /** Dose actions recorded offline and not yet sent. */
  queue: readonly QueuedDose[];
  /** Goes to a page, or to one handover. */
  onOpen: (target: TodayTarget) => void;
  /** Opens Handovers on its "New handover" form. */
  onNewHandover: () => void;
}) {
  const ids = useId();
  const [recording, setRecording] = useState<Recording | null>(null);
  const { isSettling, mark } = useSettling();
  const zone = p.group.timezone,
    role = p.group.role,
    manages = role === 'PRIMARY_ADMIN' || role === 'FAMILY_MEMBER',
    nameOf = (id: string) => p.members.find((m) => m.userId === id)?.name;
  const needs = attention({
      tasks,
      doses,
      me: p.me,
      role,
      zone,
      waitingRequests,
      nameOf,
    }),
    handovers = nextHandovers(tasks, zone, nameOf),
    progress = dayProgress(doses),
    coming = comingDoses(doses, zone);
  const nextDose = coming.next ? doses.find((d) => d.id === coming.next?.id) : undefined,
    nextQueued = nextDose ? entryForDose(queue, nextDose.id) : undefined,
    waiting = p.disabled || (!!nextDose && isSettling(nextDose));
  // The dialog always works on the newest copy of the dose; it goes when the dose is no longer
  // one that can be recorded (somebody else recorded it meanwhile).
  const open = recording ? doses.find((d) => d.id === recording.id) : undefined,
    recordable = open && (open.status === 'SCHEDULED' || open.status === 'MISSED');
  async function record(d: Dose, body: DoseAck) {
    const version = d.version;
    const ok = await run(p, '/medication-logs/' + d.id + '/ack', 'POST', body, version);
    if (ok) mark(d.id, version);
    return ok;
  }
  const doseRow = (d: DoseLine) => (
    <li key={d.id}>
      <span className="today-time">{d.time}</span>
      <span className="today-row-main">
        <strong>{d.name}</strong>
        {d.note && <span>{d.note}</span>}
      </span>
    </li>
  );
  return (
    <div className="today">
      {needs.lines.length > 0 && (
        <article className="card today-attention" aria-labelledby={ids + 'attention'}>
          <h2 id={ids + 'attention'}>Needs attention</h2>
          <ul className="today-list">
            {needs.lines.map((line) => (
              <li key={line.key}>
                <span className="today-row-main">
                  <strong>{line.title}</strong>
                  <span>{line.detail}</span>
                </span>
                <button
                  type="button"
                  className="link-action"
                  disabled={locked}
                  onClick={() => onOpen(line.target)}
                  aria-label={line.action + ': ' + line.title}
                >
                  {line.action}
                </button>
              </li>
            ))}
          </ul>
          {needs.more > 0 && <p className="muted today-more">and {needs.more} more</p>}
        </article>
      )}
      <div className="today-grid">
        <article className="card today-card" aria-labelledby={ids + 'medicines'}>
          <h2 id={ids + 'medicines'}>Today’s medicines</h2>
          {progress.total > 0 ? (
            <div className="day-progress">
              <progress
                className="progress-bar"
                max={progress.total}
                value={progress.taken}
                aria-label={'Doses taken: ' + progress.text}
              />
              <p className="day-progress-text">
                {progress.text}
                {progress.asNeeded > 0 && ' · ' + progress.asNeeded + ' as needed'}
              </p>
            </div>
          ) : (
            <p className="muted">No doses are scheduled for today.</p>
          )}
          {coming.next && nextDose && (
            <div className="today-next">
              <p>
                <small>Next dose · {coming.next.time}</small>
                <strong>{coming.next.name}</strong>
                {coming.next.note && <span>{coming.next.note}</span>}
              </p>
              {nextQueued ? (
                <p className="muted">Recorded offline, waiting to be sent.</p>
              ) : online ? (
                <div className="actions">
                  <button
                    type="button"
                    className="primary"
                    disabled={waiting}
                    onClick={() => setRecording({ id: nextDose.id, next: 'TAKEN' })}
                  >
                    Taken
                  </button>
                  <button
                    type="button"
                    disabled={waiting}
                    onClick={() => setRecording({ id: nextDose.id, next: 'SKIPPED' })}
                  >
                    Skipped
                  </button>
                </div>
              ) : (
                <p className="muted">Offline: record it on Medications.</p>
              )}
            </div>
          )}
          {progress.total > 0 && !coming.next && (
            <p className="today-done">
              <Icon name="check" size={18} />
              Nothing is waiting: every dose of today has been recorded.
            </p>
          )}
          {coming.later.length > 0 && (
            <>
              <h3 className="today-sub">Later today</h3>
              <ul className="today-list">{coming.later.map(doseRow)}</ul>
              {coming.more > 0 && <p className="muted today-more">and {coming.more} more</p>}
            </>
          )}
          <p className="today-foot">
            <button
              type="button"
              className="link-button"
              disabled={locked}
              onClick={() => onOpen({ page: 'Medications' })}
            >
              See all of today’s doses
            </button>
          </p>
        </article>
        <article className="card today-card" aria-labelledby={ids + 'handovers'}>
          <h2 id={ids + 'handovers'}>
            {role === 'CAREGIVER' ? 'Your handovers next 7 days' : 'Handovers next 7 days'}
            {handovers.total > 0 && <span className="today-count">{handovers.total} open</span>}
          </h2>
          {handovers.lines.length ? (
            <ul className="today-list">
              {handovers.lines.map((line) => (
                <li key={line.id}>
                  <span className="today-row-main">
                    <button
                      type="button"
                      className="today-title-link"
                      disabled={locked}
                      onClick={() => onOpen({ page: 'Handovers', taskId: line.id })}
                    >
                      {line.title}
                    </button>
                    <span>{line.detail}</span>
                  </span>
                  <span className={'status tone-' + line.tone}>{line.status}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">
              {role === 'CAREGIVER'
                ? 'No open handover is assigned to you in the next 7 days.'
                : 'No open handover is planned in the next 7 days.'}
            </p>
          )}
          <p className="today-foot">
            <button
              type="button"
              className="link-button"
              disabled={locked}
              onClick={() => onOpen({ page: 'Handovers' })}
            >
              See all handovers
            </button>
            {manages && online && (
              <button
                type="button"
                className="with-icon"
                disabled={p.disabled}
                onClick={onNewHandover}
              >
                <Icon name="plus" size={18} />
                New handover
              </button>
            )}
          </p>
        </article>
      </div>
      {recording && open && recordable && (
        <RecordDoseDialog
          dose={open}
          next={recording.next}
          me={p.me}
          members={p.members}
          zone={zone}
          disabled={p.disabled}
          onError={p.onError}
          record={(ack) => record(open, ack)}
          close={() => setRecording(null)}
        />
      )}
    </div>
  );
}

/** The way to the rest of the care circle, with what is there: the last thing on the page. */
export function TodayLinks({
  documentCount,
  memberCount,
  locked,
  onOpen,
}: {
  documentCount: number;
  memberCount: number;
  locked: boolean;
  onOpen: (target: TodayTarget) => void;
}) {
  return (
    <nav className="today-links" aria-label="More of this care circle">
      <button type="button" disabled={locked} onClick={() => onOpen({ page: 'Vault' })}>
        <span className="with-icon">
          <Icon name="file" size={18} />
          Vault
        </span>
        <span>{counted(documentCount, 'document', 'documents')}</span>
      </button>
      <button type="button" disabled={locked} onClick={() => onOpen({ page: 'Team' })}>
        <span className="with-icon">
          <Icon name="people" size={18} />
          Team
        </span>
        <span>{counted(memberCount, 'member', 'members')}</span>
      </button>
    </nav>
  );
}
