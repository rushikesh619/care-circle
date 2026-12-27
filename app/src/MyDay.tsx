// "My day" (UI/UX step 28): Overview in the simple view of a care recipient. In large type: the
// next medicine with "I took it" and "I did not take it", the rest of today's medicines, the
// visits coming up, the first two people to call, and the emergency details. Read from the
// records the workspace has already loaded, with the rules the Today page uses (today-rules.mts).
import { useId, useState } from 'react';
import type { Dose, Task } from './api-types';
import { CallList } from './CallList';
import { run, useSettling, type CareProps } from './care-common';
import { RecordDoseDialog } from './DoseDialogs';
import { entryForDose, type DoseAck, type QueuedDose } from './dose-queue-rules.mts';
import { firstToCall } from './emergency-rules.mts';
import { dayProgress, zoneTime } from './medication-rules.mts';
import { greeting } from './simple-view-rules.mts';
import { comingDoses, nextHandovers } from './today-rules.mts';
import { Icon } from './ui/Icon';

type Recording = { id: string; next: 'TAKEN' | 'SKIPPED' };

export function MyDay({
  p,
  name,
  tasks,
  doses,
  online,
  queue,
  onEmergency,
}: {
  p: CareProps;
  /** The person's own name, for the greeting. */
  name: string;
  tasks: readonly Task[];
  doses: readonly Dose[];
  online: boolean;
  /** Dose actions recorded offline and not yet sent. */
  queue: readonly QueuedDose[];
  /** Opens the Emergency view, as the SOS button does. */
  onEmergency: () => void;
}) {
  const ids = useId();
  const [recording, setRecording] = useState<Recording | null>(null);
  const { isSettling, mark } = useSettling();
  const zone = p.group.timezone,
    nameOf = (id: string) => p.members.find((m) => m.userId === id)?.name;
  const hour = zoneTime(new Date().toISOString(), zone)?.hour ?? 12;
  const progress = dayProgress(doses),
    coming = comingDoses(doses, zone),
    // What is coming, not what is late: an overdue handover is for the family to sort out.
    visits = nextHandovers(tasks, zone, nameOf).lines.filter((line) => line.status !== 'Overdue'),
    calls = firstToCall(p.group.emergencyContacts);
  const nextDose = coming.next ? doses.find((d) => d.id === coming.next?.id) : undefined,
    nextQueued = nextDose ? entryForDose(queue, nextDose.id) : undefined,
    waiting = p.disabled || (!!nextDose && isSettling(nextDose));
  // The dialog always works on the newest copy of the dose, and goes when somebody else has
  // recorded it meanwhile.
  const open = recording ? doses.find((d) => d.id === recording.id) : undefined,
    recordable = open && (open.status === 'SCHEDULED' || open.status === 'MISSED');
  async function record(d: Dose, body: DoseAck) {
    const version = d.version;
    const ok = await run(p, '/medication-logs/' + d.id + '/ack', 'POST', body, version);
    if (ok) mark(d.id, version);
    return ok;
  }
  return (
    <div className="my-day">
      <p className="my-day-greeting">{greeting(hour, name)}</p>
      <article className="card my-day-card" aria-labelledby={ids + 'medicines'}>
        <h2 id={ids + 'medicines'}>Your medicines</h2>
        {coming.next && nextDose ? (
          <>
            <div className="my-day-next">
              <small>Next · {coming.next.time}</small>
              <strong>{coming.next.name}</strong>
              {coming.next.note && <span>{coming.next.note}</span>}
            </div>
            {nextQueued ? (
              <p className="muted">Saved on this phone. It is sent when the connection is back.</p>
            ) : online ? (
              <div className="my-day-actions">
                <button
                  type="button"
                  className="primary with-icon"
                  disabled={waiting}
                  onClick={() => setRecording({ id: nextDose.id, next: 'TAKEN' })}
                >
                  <Icon name="check" size={22} />I took it
                </button>
                <button
                  type="button"
                  disabled={waiting}
                  onClick={() => setRecording({ id: nextDose.id, next: 'SKIPPED' })}
                >
                  I did not take it
                </button>
              </div>
            ) : (
              <p className="muted">No connection: record it on Medicines.</p>
            )}
          </>
        ) : (
          <p className="my-day-done">
            {progress.total > 0
              ? 'Nothing more today: every medicine of today has been recorded.'
              : 'No medicines today.'}
          </p>
        )}
        {coming.later.length > 0 && (
          <ul className="my-day-list" aria-label="Later today">
            {coming.later.map((d) => (
              <li key={d.id}>
                <span className="my-day-time">{d.time}</span>
                <span>
                  {d.name}
                  {d.note && <small>{d.note}</small>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </article>
      <article className="card my-day-card" aria-labelledby={ids + 'visits'}>
        <h2 id={ids + 'visits'}>Coming up</h2>
        {visits.length ? (
          <ul className="my-day-list">
            {visits.map((line) => (
              <li key={line.id}>
                <span>
                  <strong>{line.title}</strong>
                  <small>{line.detail}</small>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">Nothing is planned for the next 7 days.</p>
        )}
      </article>
      <article className="card my-day-card" aria-labelledby={ids + 'calls'}>
        <h2 id={ids + 'calls'}>Call family</h2>
        {calls.first.length ? (
          <CallList calls={calls.first} labelledBy={ids + 'calls'} />
        ) : (
          <p className="muted">No numbers are saved yet. A family member can add them.</p>
        )}
      </article>
      <button type="button" className="my-day-sos with-icon" onClick={onEmergency}>
        <Icon name="alert" size={24} />
        Open my emergency details
      </button>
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
