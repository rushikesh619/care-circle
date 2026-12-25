import { safeHandler } from './safe-handler';
import { useWording } from './app-mode-store';
import React, { useState } from 'react';
import {
  PageMore,
  dateInput,
  instant,
  manager,
  run,
  title,
  usePage,
  type CareProps as Props,
} from './care-common';
import { downloadDocument } from './Vault';
import type { Group, Member, Notification, Medication, Dose, Timeline } from './api-types';
import { pageReader, readResponse } from './api-response';
import {
  entryForDose,
  overlayLabel,
  reviewReason,
  type DoseAck,
  type QueuedDose,
} from './dose-queue-rules.mts';
import { ListControls } from './ListControls';
import { DateTime12 } from './DateTime12';
import { formatClock, parseClock } from './time-12h.mts';
import { emptyFilters, withDayRange, withListQuery, type ListFilters } from './list-query.mts';
import {
  groupNotifications,
  notificationInitial,
  notificationTarget,
  notificationText,
  timeAgo,
  type NotificationTarget,
} from './notification-text.mts';
import { readAll, readOne } from './notification-actions';
/**
 * The questions asked before recording a dose, online or offline. Null when the user cancels or
 * leaves a required reason empty.
 */
export function askDoseAck(d: Dose, next: 'TAKEN' | 'SKIPPED', me: string): DoseAck | null {
  if (
    !window.confirm(
      'Record only an action that already happened. This does not confirm whether another person administered a dose.',
    )
  )
    return null;
  const b: DoseAck = { status: next, actedAt: new Date().toISOString() };
  if (next === 'SKIPPED') {
    const x = window.prompt('Reason for skipped dose');
    if (!x?.trim()) return null;
    b.skipReason = x.trim();
  }
  if (d.status === 'MISSED') {
    const x = window.prompt('Reason for late recording');
    if (!x?.trim()) return null;
    b.lateReason = x.trim();
  }
  const claim = d.claim && new Date(d.claim.expiresAt) > new Date() ? d.claim : null;
  if (claim && claim.userId !== me) {
    if (
      !window.confirm(
        'Another member has a recorded claim. Confirm this is an action that already occurred.',
      )
    )
      return null;
    b.claimConflictAcknowledged = true;
  }
  return b;
}
/** Overlay for a dose with a queued offline action: intended status, last confirmed, review link. */
function PendingDose({ q, d, onReview }: { q: QueuedDose; d: Dose; onReview?: () => void }) {
  return (
    <div className={'pending-sync' + (q.state === 'NEEDS_REVIEW' ? ' needs-review' : '')}>
      <p className="status" role="status">
        {overlayLabel(q)}
      </p>
      <p>
        Last confirmed: {title(d.status)}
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
function MedForm({ p, m, done }: { p: Props; m?: Medication; done: () => void }) {
  const copy = useWording();
  const [name, setName] = useState(m?.name || ''),
    [dosage, setDosage] = useState(m?.dosage || ''),
    [instructions, setInstructions] = useState(m?.instructions || ''),
    [source, setSource] = useState(m?.source || ''),
    [frequency, setFrequency] = useState<string>(m?.frequencyType || 'FIXED_TIMES'),
    [fixed, setFixed] = useState<string>(
      (m?.frequencyType === 'FIXED_TIMES' ? m.fixedTimes : []).map(formatClock).join(', '),
    ),
    [hours, setHours] = useState(
      m?.frequencyType === 'INTERVAL_HOURS'
        ? m.intervalHours
        : m?.frequencyType === 'PRN'
          ? m.minIntervalHours
          : 1,
    ),
    [start, setStart] = useState(dateInput(m?.startAt)),
    [end, setEnd] = useState(dateInput(m?.endAt)),
    [prescription, setPrescription] = useState(m?.linkedPrescriptionDocId || '');
  const prescriptions = usePage(
    p,
    '/groups/' + p.group.id + '/documents?category=PRESCRIPTION',
    pageReader('DocumentPage'),
  );
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const typed = fixed
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
      times = typed.map(parseClock).filter((x): x is string => x !== null);
    if (
      frequency === 'FIXED_TIMES' &&
      (!times.length ||
        times.length !== typed.length ||
        times.length > 24 ||
        new Set(times).size !== times.length)
    ) {
      p.onError('Enter unique times separated by commas, such as 8:00 AM, 2:30 PM, 9 PM.');
      return;
    }
    if (!start) {
      p.onError('Choose a start date.');
      return;
    }
    const b = {
      name,
      dosage,
      instructions,
      source,
      linkedPrescriptionDocId: prescription || null,
      startAt: instant(start),
      endAt: end ? instant(end) : null,
      frequencyType: frequency,
      ...(frequency === 'FIXED_TIMES'
        ? { fixedTimes: times }
        : frequency === 'INTERVAL_HOURS'
          ? { intervalHours: Number(hours) }
          : { minIntervalHours: Number(hours) }),
    };
    if (
      await run(
        p,
        m ? '/medications/' + m.id : '/groups/' + p.group.id + '/medications',
        m ? 'PATCH' : 'POST',
        b,
        m?.version,
      )
    )
      done();
  }
  return (
    <form className="group-form care-form" onSubmit={safeHandler(p.onError, save)}>
      <p className="muted">{copy.medicationHint}</p>
      <label>
        Regimen name
        <input required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Recorded dose text
        <input
          required
          maxLength={200}
          value={dosage}
          onChange={(e) => setDosage(e.target.value)}
        />
      </label>
      <label>
        Recorded instructions
        <textarea
          required
          maxLength={2000}
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
        />
      </label>
      <label>
        Recorded source / clinician
        <input
          required
          maxLength={500}
          value={source}
          onChange={(e) => setSource(e.target.value)}
        />
      </label>
      <DateTime12 label="Start (device timezone)" required value={start} onChange={setStart} />
      <DateTime12
        label="End, optional and exclusive (leave the date empty for no end)"
        value={end}
        onChange={setEnd}
      />
      <label>
        Linked prescription
        <select value={prescription} onChange={(e) => setPrescription(e.target.value)}>
          <option value="">None</option>
          {[
            ...new Map(
              [
                ...(prescription
                  ? [{ id: prescription, title: 'Existing linked prescription' }]
                  : []),
                ...prescriptions.items,
              ].map((d) => [d.id, d]),
            ).values(),
          ].map((d) => (
            <option key={d.id} value={d.id}>
              {d.title}
            </option>
          ))}
        </select>
      </label>
      <PageMore data={prescriptions} disabled={p.disabled} />
      <label>
        Schedule type
        <select value={frequency} onChange={(e) => setFrequency(e.target.value)}>
          <option value="FIXED_TIMES">Fixed local times</option>
          <option value="INTERVAL_HOURS">Recorded interval</option>
          <option value="PRN">As needed (PRN)</option>
        </select>
      </label>
      {frequency === 'FIXED_TIMES' ? (
        <label>
          Recorded times in {p.group.timezone} (comma separated, e.g. 8:00 AM, 9 PM)
          <input required value={fixed} onChange={(e) => setFixed(e.target.value)} />
        </label>
      ) : (
        <label>
          {frequency === 'PRN'
            ? 'Recorded minimum interval for warning (hours)'
            : 'Recorded interval (hours)'}
          <input
            type="number"
            min={1}
            max={168}
            required
            value={hours}
            onChange={(e) => setHours(Number(e.target.value))}
          />
        </label>
      )}
      <div className="actions">
        <button className="primary" disabled={p.disabled}>
          {m ? 'Save revision' : 'Record regimen'}
        </button>
        <button type="button" disabled={p.disabled} onClick={done}>
          Cancel
        </button>
      </div>
    </form>
  );
}
function Regimen({ p, m }: { p: Props; m: Medication }) {
  const [edit, setEdit] = useState(false);
  async function stop() {
    const reason = window.prompt('Reason for stopping the recorded regimen (1–500 characters).');
    if (reason?.trim())
      await run(p, '/medications/' + m.id + '/stop', 'PATCH', { reason: reason.trim() }, m.version);
  }
  async function prn() {
    if (
      !window.confirm(
        'Record only a dose that has already occurred. This is not permission to administer another dose.',
      )
    )
      return;
    const warningAcknowledged = window.confirm(
      'A recorded minimum interval may apply. Acknowledge that this is only a record, not a safety determination?',
    );
    if (!warningAcknowledged) return;
    await run(
      p,
      '/medications/' + m.id + '/prn-logs',
      'POST',
      { actedAt: new Date().toISOString(), warningAcknowledged },
      m.version,
    );
  }
  return (
    <article className="card">
      <h3>{m.name}</h3>
      <p>
        {m.dosage} · {title(m.frequencyType)} · {m.isActive ? 'Active' : 'Stopped'}
      </p>
      <p>{m.instructions}</p>
      <p>
        {m.frequencyType === 'FIXED_TIMES'
          ? m.fixedTimes.map(formatClock).join(', ') + ' · ' + m.timezone
          : m.frequencyType === 'INTERVAL_HOURS'
            ? 'Recorded interval: ' + m.intervalHours + 'h'
            : 'Recorded warning interval: ' + m.minIntervalHours + 'h'}
      </p>
      <small>
        Source: {m.source} · Revision {m.scheduleVersion}
      </small>
      {m.linkedPrescriptionDocId && (
        <div>
          <button
            disabled={p.disabled}
            onClick={safeHandler(p.onError, async () => {
              try {
                const d = await readResponse(
                  p.request,
                  'Document',
                  '/documents/' + m.linkedPrescriptionDocId,
                );
                await downloadDocument(p.request, d);
              } catch (e) {
                p.onError(e instanceof Error ? title(e.message) : 'Download failed');
              }
            })}
          >
            Download prescription
          </button>
        </div>
      )}
      <div className="actions">
        {manager(p) && m.isActive && (
          <>
            <button disabled={p.disabled} onClick={() => setEdit(!edit)}>
              Edit regimen
            </button>
            <button
              className="danger-outline"
              disabled={p.disabled}
              onClick={safeHandler(p.onError, stop)}
            >
              Stop regimen
            </button>
          </>
        )}
        {m.isActive && m.frequencyType === 'PRN' && (
          <button disabled={p.disabled} onClick={safeHandler(p.onError, prn)}>
            Record PRN already taken
          </button>
        )}
      </div>
      {edit && m.isActive && <MedForm p={p} m={m} done={() => setEdit(false)} />}
    </article>
  );
}
function DoseCard({ p, d }: { p: Props; d: Dose }) {
  const [correct, setCorrect] = useState(false),
    [status, setStatus] = useState<string>(d.status),
    [reason, setReason] = useState(''),
    [skip, setSkip] = useState(d.skipReason || ''),
    [acted, setActed] = useState(dateInput(d.actedAt));
  const path = '/medication-logs/' + d.id,
    unresolved = ['SCHEDULED', 'MISSED'].includes(d.status),
    claim = d.claim && new Date(d.claim.expiresAt) > new Date() ? d.claim : null;
  // An offline action waiting to sync (or needing review) replaces every dose action here.
  const queued = entryForDose(p.queue ?? [], d.id);
  async function ack(next: 'TAKEN' | 'SKIPPED') {
    const b = askDoseAck(d, next, p.me);
    if (b) await run(p, path + '/ack', 'POST', b, d.version);
  }
  return (
    <article className="card">
      <h3>{d.medicationName}</h3>
      <p>
        {d.dosage} · {p.fmt(d.scheduledAt || d.actedAt)}
      </p>
      {queued ? (
        <PendingDose q={queued} d={d} onReview={p.onReview} />
      ) : (
        <p className="status">{title(d.status)}</p>
      )}
      {claim && (
        <p>
          Claimed by {p.members.find((m) => m.userId === claim.userId)?.name || 'Member'} until{' '}
          {p.fmt(claim.expiresAt)}
        </p>
      )}
      {d.status === 'MISSED' && (
        <p className="muted">Unconfirmed at deadline; not proof of omission.</p>
      )}
      {d.actedAt && <p>Reported time: {p.fmt(d.actedAt)}</p>}
      {d.skipReason && <p>Reason: {d.skipReason}</p>}
      {unresolved && !queued && (
        <div className="actions">
          <button
            disabled={p.disabled || !!claim}
            onClick={safeHandler(p.onError, () =>
              run(p, path + '/claim', 'POST', undefined, d.version),
            )}
          >
            Claim
          </button>
          {claim && claim.userId === p.me && (
            <button
              disabled={p.disabled}
              onClick={safeHandler(p.onError, () =>
                run(p, path + '/release', 'POST', undefined, d.version),
              )}
            >
              Release
            </button>
          )}
          <button
            className="primary"
            disabled={p.disabled}
            onClick={safeHandler(p.onError, () => ack('TAKEN'))}
          >
            Taken
          </button>
          <button disabled={p.disabled} onClick={safeHandler(p.onError, () => ack('SKIPPED'))}>
            Skipped
          </button>
        </div>
      )}
      {manager(p) && !queued && ['TAKEN', 'SKIPPED'].includes(d.status) && (
        <button disabled={p.disabled} onClick={() => setCorrect(!correct)}>
          Correct record
        </button>
      )}
      {correct && (
        <form
          className="group-form care-form"
          onSubmit={safeHandler(p.onError, async (e) => {
            e.preventDefault();
            if (
              await run(
                p,
                path + '/correct',
                'POST',
                {
                  status,
                  actedAt: instant(acted),
                  reason,
                  ...(status === 'SKIPPED' ? { skipReason: skip } : {}),
                },
                d.version,
              )
            )
              setCorrect(false);
          })}
        >
          <label>
            Corrected status
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option>TAKEN</option>
              <option>SKIPPED</option>
            </select>
          </label>
          <DateTime12 label="Actual reported time" required value={acted} onChange={setActed} />
          {status === 'SKIPPED' && (
            <label>
              Skip reason
              <input
                required
                maxLength={500}
                value={skip}
                onChange={(e) => setSkip(e.target.value)}
              />
            </label>
          )}
          <label>
            Correction reason
            <input
              required
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <button className="primary" disabled={p.disabled}>
            Save correction
          </button>
        </form>
      )}
    </article>
  );
}
function groupDay(zone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}
const doseDefaults: ListFilters = { sort: 'oldest', values: {} },
  regimenDefaults: ListFilters = { sort: 'newest', values: { isActive: 'true' } };
/** Offline dose tracker: today's doses from the last confirmed snapshot, read-only. */
export function OfflineDoses({
  doses,
  members,
  fmt,
  syncedAt,
  me,
  queue,
  canRecord,
  onRecord,
  onReview,
  onError,
}: {
  doses: Dose[];
  members: Member[];
  fmt: (iso?: string | null) => string;
  syncedAt: string;
  me: string;
  queue: QueuedDose[];
  /** False when this browser cannot store offline actions or another action is being saved. */
  canRecord: boolean;
  /** Saves the action on this device; rejects when it could not be stored. */
  onRecord: (d: Dose, ack: DoseAck) => Promise<void>;
  onReview: () => void;
  onError: (message: string) => void;
}) {
  const [saving, setSaving] = useState(false);
  async function record(d: Dose, next: 'TAKEN' | 'SKIPPED') {
    const b = askDoseAck(d, next, me);
    if (!b) return;
    setSaving(true);
    try {
      await onRecord(d, b);
    } finally {
      setSaving(false);
    }
  }
  const at = (d: Dose) => Date.parse(d.scheduledAt || d.actedAt || '1970-01-01T00:00:00Z');
  const sorted = [...doses].sort((a, b) => at(a) - at(b));
  return (
    <section>
      <h2>Dose tracker</h2>
      <p className="muted" role="status">
        Offline copy of today&apos;s doses from {syncedAt}. Someone else may have recorded a dose
        since then. Taken and Skipped are saved on this device and sent when you reconnect.
      </p>
      {sorted.length ? (
        sorted.map((d) => (
          <article className="card" key={d.id}>
            <h3>{d.medicationName}</h3>
            <p>
              {d.dosage} · {fmt(d.scheduledAt || d.actedAt)}
            </p>
            {entryForDose(queue, d.id) ? (
              <PendingDose q={entryForDose(queue, d.id)!} d={d} onReview={onReview} />
            ) : (
              <p className="status">Last confirmed: {title(d.status)}</p>
            )}
            {d.actedBy && d.actedAt && (
              <p>
                Recorded by {members.find((m) => m.userId === d.actedBy)?.name || 'a member'} at{' '}
                {fmt(d.actedAt)}
              </p>
            )}
            {!entryForDose(queue, d.id) &&
              d.doseType === 'SCHEDULED' &&
              ['SCHEDULED', 'MISSED'].includes(d.status) && (
                <div className="actions">
                  <button
                    className="primary"
                    disabled={!canRecord || saving}
                    onClick={safeHandler(onError, () => record(d, 'TAKEN'))}
                  >
                    Taken
                  </button>
                  <button
                    disabled={!canRecord || saving}
                    onClick={safeHandler(onError, () => record(d, 'SKIPPED'))}
                  >
                    Skipped
                  </button>
                </div>
              )}
          </article>
        ))
      ) : (
        <p>No doses for today in the last snapshot.</p>
      )}
    </section>
  );
}
export function Medications(p: Props) {
  const [create, setCreate] = useState(false),
    [date, setDate] = useState(() => groupDay(p.group.timezone)),
    [doseFilters, setDoseFilters] = useState<ListFilters>(doseDefaults),
    [regimenFilters, setRegimenFilters] = useState<ListFilters>(regimenDefaults);
  const base = '/groups/' + p.group.id,
    // Doses are ordered on the client by scheduled (or PRN action) time, so only the filters
    // go to the server; the sort choice picks the direction.
    logs = usePage(
      p,
      withListQuery(base + '/medication-logs?date=' + date, {
        sort: 'newest',
        values: doseFilters.values,
      }),
      pageReader('DosePage'),
    ),
    meds = usePage(
      p,
      withListQuery(base + '/medications', regimenFilters),
      pageReader('MedicationPage'),
    );
  const doseTime = (d: Dose) => Date.parse(d.scheduledAt || d.actedAt || '1970-01-01T00:00:00Z');
  return (
    <div className="columns">
      <section>
        <h2>Dose tracker</h2>
        <p>MISSED means unconfirmed, not proven omitted. Claims are coordination only.</p>
        <label className="filter-label">
          Date · {p.group.timezone}
          <input
            type="date"
            max="9999-12-31"
            required
            value={date}
            onChange={(e) => {
              if (e.target.value) setDate(e.target.value);
            }}
          />
        </label>
        <ListControls
          label="Filter and sort doses"
          value={doseFilters}
          onChange={setDoseFilters}
          defaults={doseDefaults}
          sortLabels={{ oldest: 'Earliest time first', newest: 'Latest time first' }}
          fields={[
            {
              kind: 'select',
              key: 'status',
              label: 'Status',
              options: ['SCHEDULED', 'TAKEN', 'SKIPPED', 'MISSED', 'CANCELLED'],
            },
            {
              kind: 'select',
              key: 'medicationId',
              label: 'Regimen',
              allLabel: 'All regimens',
              options: meds.items.map((m) => ({ value: m.id, label: m.name })),
            },
          ]}
        />
        {logs.items
          .slice()
          .sort((a, b) =>
            doseFilters.sort === 'oldest' ? doseTime(a) - doseTime(b) : doseTime(b) - doseTime(a),
          )
          .map((d) => (
            <DoseCard key={d.id + ':' + d.version} p={p} d={d} />
          ))}
        {!logs.items.length && (
          <article className="card">
            {logs.loading ? 'Loading…' : 'No recorded doses match this date and filter.'}
          </article>
        )}
        <PageMore data={logs} disabled={p.disabled} />
      </section>
      <section>
        <div className="section-head">
          <h2>Recorded regimens</h2>
          {manager(p) && (
            <button className="primary" disabled={p.disabled} onClick={() => setCreate(!create)}>
              New regimen
            </button>
          )}
        </div>
        {create && (
          <article className="card">
            <MedForm p={p} done={() => setCreate(false)} />
          </article>
        )}
        <ListControls
          label="Filter and sort regimens"
          value={regimenFilters}
          onChange={setRegimenFilters}
          defaults={regimenDefaults}
          fields={[
            { kind: 'search', key: 'q', label: 'Search name', placeholder: 'Medication name' },
            {
              kind: 'select',
              key: 'isActive',
              label: 'Status',
              allLabel: 'Active and stopped',
              options: [
                { value: 'true', label: 'Active' },
                { value: 'false', label: 'Stopped' },
              ],
            },
          ]}
        />
        {meds.items.map((m) => (
          <Regimen key={m.id + ':' + m.version} p={p} m={m} />
        ))}
        {!meds.items.length && (
          <p>{meds.loading ? 'Loading…' : 'No regimens match this filter.'}</p>
        )}
        <PageMore data={meds} disabled={p.disabled} />
      </section>
    </div>
  );
}
const eventLabels: Record<string, string> = {
  GROUP_CREATED: 'Care circle created',
  MEMBER_JOINED: 'Member joined',
  MEMBER_REMOVED: 'Member removed',
  TASK_COMPLETED: 'Handover completed',
  TASK_CORRECTED: 'Handover outcome corrected',
  DOCUMENT_UPLOADED: 'Document uploaded',
  MEDICATION_STARTED: 'Regimen recorded',
  MEDICATION_UPDATED: 'Regimen updated',
  MEDICATION_STOPPED: 'Regimen stopped',
  EMERGENCY_NOTE: 'Emergency coordination note',
};
function TimelineIcon({ type }: { type: string }) {
  const path = type.startsWith('MEDICATION_')
    ? 'M5 19a6 6 0 0 1 0-8l6-6a6 6 0 0 1 8 8l-6 6a6 6 0 0 1-8 0z M8 8l8 8'
    : type.startsWith('TASK_')
      ? 'M6 3h12v18H6z M9 12l2 2 4-4'
      : type.startsWith('MEMBER_')
        ? 'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M17 8h5'
        : type === 'EMERGENCY_NOTE'
          ? 'M4 4h16v13H9l-5 4z M8 8h8 M8 12h5'
          : 'M12 8v5l3 2 M3 12a9 9 0 1 0 3-7 M3 3v6h6';
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  );
}
function TimelineCard({ p, r }: { p: Props; r: Timeline }) {
  const kind = r.entryType.startsWith('MEDICATION_')
    ? 'medication'
    : r.entryType.startsWith('TASK_')
      ? 'task'
      : r.entryType === 'EMERGENCY_NOTE'
        ? 'emergency'
        : 'group';
  const actor =
    r.actorName ||
    p.members.find((m) => m.userId === r.actorId)?.name ||
    (r.actorId ? 'Member' : 'Not recorded');
  return (
    <li className={'timeline-event timeline-' + kind}>
      <div className="timeline-marker">
        <TimelineIcon type={r.entryType} />
      </div>
      <article className="timeline-card">
        <div className="timeline-card-top">
          <div>
            <span className="timeline-category">
              {eventLabels[r.entryType] || title(r.entryType)}
            </span>
            <h3>{r.sourceTitle || r.title}</h3>
          </div>
          <time dateTime={r.occurredAt}>{p.fmt(r.occurredAt)}</time>
        </div>
        <p className="timeline-actor">
          Recorded by <strong>{actor}</strong>
        </p>
        {r.summary && (
          <div className="timeline-summary">
            <small>
              {kind === 'task'
                ? 'Outcome summary'
                : kind === 'medication'
                  ? 'Recorded instructions'
                  : 'Note'}
            </small>
            <p>{r.summary}</p>
          </div>
        )}
        {r.details && r.details.length > 0 && (
          <dl className="timeline-details">
            {r.details.map((d, i) => (
              <div key={i}>
                <dt>{d.label}</dt>
                <dd>{d.kind === 'DATETIME' ? p.fmt(d.value) : d.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {r.detailBasis === 'PARTIAL' && (
          <p className="timeline-unavailable">Some original event details were not recorded.</p>
        )}
      </article>
    </li>
  );
}
const auditEntityLabels: Record<string, string> = {
  GROUP: 'Care circle',
  MEMBERSHIP: 'Membership',
  INVITE: 'Invite',
  TASK: 'Handover',
  MEDICATION: 'Regimen',
  DOSE: 'Dose',
  DOCUMENT: 'Document',
  TIMELINE: 'Timeline note',
  NOTIFICATION: 'Notification',
};
const dateRangeFields = [
  { kind: 'date', key: 'fromDay', label: 'From' },
  { kind: 'date', key: 'toDay', label: 'To' },
] as const;
function AuditTrail(p: Props) {
  const [filters, setFilters] = useState<ListFilters>(emptyFilters);
  const list = usePage(
    p,
    withListQuery('/groups/' + p.group.id + '/audit-logs', withDayRange(filters, p.group.timezone)),
    pageReader('AuditPage'),
  );
  return (
    <section className="card timeline-panel">
      <div className="section-head">
        <div>
          <h2>Audit trail</h2>
          <p className="muted">Authorized activity and change history.</p>
        </div>
      </div>
      <ListControls
        label="Filter and sort the audit trail"
        value={filters}
        onChange={setFilters}
        fields={[
          {
            kind: 'select',
            key: 'entityType',
            label: 'Record type',
            options: Object.entries(auditEntityLabels).map(([value, label]) => ({ value, label })),
          },
          ...dateRangeFields,
        ]}
      />
      {list.items.map((r) => (
        <div className="audit-line" key={r.id}>
          <div>
            <strong>{title(r.action)}</strong>
            <p>
              {r.actorType === 'SYSTEM'
                ? 'System'
                : r.actorName ||
                  p.members.find((m) => m.userId === r.actorId)?.name ||
                  'Member'}{' '}
              · {p.fmt(r.occurredAt)}
            </p>
            <small>
              {title(r.entityType)}
              {r.metadata?.changedFields?.length ? ' · ' + r.metadata.changedFields.join(', ') : ''}
            </small>
          </div>
          <details>
            <summary>Details</summary>
            <p>Request: {r.requestId}</p>
            {r.metadata?.oldVersion !== undefined && (
              <p>Previous version: {r.metadata.oldVersion}</p>
            )}
            {r.metadata?.newVersion !== undefined && <p>New version: {r.metadata.newVersion}</p>}
          </details>
        </div>
      ))}
      {!list.items.length && (
        <div className="timeline-empty">
          {list.loading ? 'Loading audit trail…' : 'No authorized audit entries match this filter.'}
        </div>
      )}
      <PageMore data={list} disabled={p.disabled} />
    </section>
  );
}
export function History(p: Props) {
  const copy = useWording();
  const [note, setNote] = useState(''),
    [filters, setFilters] = useState<ListFilters>(emptyFilters),
    [adding, setAdding] = useState(false);
  const list = usePage(
    p,
    withListQuery('/groups/' + p.group.id + '/timeline', withDayRange(filters, p.group.timezone)),
    pageReader('TimelinePage'),
  );
  return (
    <div className="stack history-view">
      <section className="card timeline-panel">
        <div className="section-head">
          <div>
            <h2>Care timeline</h2>
            <p className="muted">
              Review care history and activity for {p.group.recipient?.name || 'this recipient'}.
            </p>
          </div>
          {manager(p) && (
            <button className="primary" disabled={p.disabled} onClick={() => setAdding(!adding)}>
              {adding ? 'Close note' : 'Add emergency note'}
            </button>
          )}
        </div>
        <ListControls
          label="Filter and sort the care timeline"
          value={filters}
          onChange={setFilters}
          fields={[
            {
              kind: 'select',
              key: 'entryType',
              label: 'Activity type',
              allLabel: 'All activity',
              options: Object.entries(eventLabels).map(([value, label]) => ({ value, label })),
            },
            ...dateRangeFields,
          ]}
        />
        {adding && manager(p) && (
          <form
            className="group-form care-form"
            onSubmit={safeHandler(p.onError, async (e) => {
              e.preventDefault();
              if (
                await run(p, '/groups/' + p.group.id + '/emergency-notes', 'POST', { text: note })
              ) {
                setNote('');
                setAdding(false);
              }
            })}
          >
            <label>
              Emergency coordination note
              <textarea
                required
                maxLength={2000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <p className="muted">{copy.historyNote}</p>
            <button className="primary" disabled={p.disabled}>
              Save note
            </button>
          </form>
        )}
        {list.items.length > 0 && (
          <ol className="timeline-list">
            {list.items.map((r) => (
              <TimelineCard p={p} r={r} key={r.id} />
            ))}
          </ol>
        )}
        {!list.items.length && (
          <div className="timeline-empty">
            {list.loading
              ? 'Loading care timeline…'
              : 'No authorized timeline entries match this filter.'}
          </div>
        )}
        <PageMore data={list} disabled={p.disabled} />
      </section>
      {manager(p) && <AuditTrail {...p} />}
    </div>
  );
}

/** Maps a notification to the timeline icon family used when nobody is named. */
const notificationIcon = (n: Notification) =>
  n.type === 'JOIN_REQUEST'
    ? 'MEMBER_JOINED'
    : n.type.startsWith('DOSE_')
      ? 'MEDICATION_STARTED'
      : n.type.startsWith('TASK_')
        ? 'TASK_COMPLETED'
        : n.type;

export function Inbox(
  p: Props & {
    groups: Group[];
    /** Opens the record a notification is about (another circle's too). */
    onOpen: (n: Notification, target: NotificationTarget) => void;
    /** Called after notifications were marked read, so the unread badge can refresh. */
    onRead: () => void;
  },
) {
  const [filters, setFilters] = useState<ListFilters>(emptyFilters),
    [marking, setMarking] = useState(false);
  const list = usePage(p, withListQuery('/notifications', filters), pageReader('NotificationPage'));
  const groups = groupNotifications(list.items),
    anyUnread = list.items.some((n) => n.state === 'UNREAD'),
    blocked = p.disabled || marking;
  const reader = { request: p.request, submit: p.submit, group: p.group.id };
  async function markOne(n: Notification) {
    if (await readOne(reader, n)) {
      p.onRead();
      await list.load();
    }
  }
  /** One request for every unread notification, or for those about one handover. */
  async function markAll(sourceId?: string) {
    if (blocked) return false;
    setMarking(true);
    try {
      await readAll(p.request, sourceId);
      p.onRead();
      await list.load();
      return true;
    } catch (e) {
      p.onError(e instanceof Error ? title(e.message) : 'Unable to mark notifications as read');
      return false;
    } finally {
      setMarking(false);
    }
  }
  async function open(n: Notification, target: NotificationTarget, unreadInGroup: number) {
    // Opening is reading: the entry (and earlier updates on the same handover) is marked read.
    if (unreadInGroup > 1 && n.sourceId) {
      if (!(await markAll(n.sourceId))) return;
    } else if (n.state === 'UNREAD') {
      if (!(await readOne(reader, n))) return;
      p.onRead();
    }
    p.onOpen(n, target);
  }
  return (
    <div className="stack">
      <article className="card">
        <div className="section-head">
          <h2>Notification inbox</h2>
          {anyUnread && (
            <button
              type="button"
              disabled={blocked}
              onClick={safeHandler(p.onError, async () => {
                await markAll();
              })}
            >
              Mark all as read
            </button>
          )}
        </div>
        <p className="muted">
          Updates on handovers and doses in your care circles, newest first. Open one to go to the
          record it is about.
        </p>
        <ListControls
          label="Filter and sort notifications"
          value={filters}
          onChange={setFilters}
          fields={[
            {
              kind: 'select',
              key: 'state',
              label: 'State',
              options: ['UNREAD', 'READ', 'RESOLVED'],
            },
          ]}
        />
      </article>
      {groups.map(({ head: n, earlier }) => {
        const text = notificationText(n, p.me),
          target = notificationTarget(n),
          initial = notificationInitial(n),
          unread = n.state === 'UNREAD',
          unreadInGroup = [n, ...earlier].filter((x) => x.state === 'UNREAD').length,
          ago = timeAgo(n.createdAt);
        return (
          <article
            className={'card notification' + (unreadInGroup ? ' notification-unread' : '')}
            key={n.id}
          >
            <div className="section-head">
              <div className="notification-main">
                <span className="avatar" aria-hidden="true">
                  {initial || <TimelineIcon type={notificationIcon(n)} />}
                </span>
                <div>
                  <h3>{text.title}</h3>
                  {text.detail && <p className="notification-detail">{text.detail}</p>}
                </div>
              </div>
              <span className="status">
                {n.priority === 'HIGH' ? 'High priority · ' : ''}
                {title(n.state)}
              </span>
            </div>
            <p className="muted">
              {p.groups.find((g) => g.id === n.groupId)?.name || 'Authorized care circle'} ·{' '}
              <time dateTime={n.createdAt}>
                {ago ? ago + ' (' + p.fmt(n.createdAt) + ')' : p.fmt(n.createdAt)}
              </time>
            </p>
            {earlier.length > 0 && (
              <details className="notification-earlier">
                <summary>
                  {earlier.length === 1 ? '1 earlier update' : earlier.length + ' earlier updates'}
                </summary>
                <ul>
                  {earlier.map((x) => (
                    <li key={x.id}>
                      {notificationText(x, p.me).title}
                      <span className="muted">
                        {' '}
                        · {timeAgo(x.createdAt) || p.fmt(x.createdAt)}
                        {x.state === 'UNREAD' ? ' · Unread' : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <div className="actions">
              {target && (
                <button
                  type="button"
                  className="primary"
                  disabled={blocked}
                  onClick={safeHandler(p.onError, () => open(n, target, unreadInGroup))}
                >
                  {target.action}
                </button>
              )}
              {unread && (
                <button
                  type="button"
                  disabled={blocked}
                  onClick={safeHandler(p.onError, () => markOne(n))}
                >
                  Mark as read
                </button>
              )}
            </div>
          </article>
        );
      })}
      {!list.items.length && (
        <article className="card">
          {list.loading
            ? 'Loading inbox…'
            : filters.values.state
              ? 'No notifications match this filter.'
              : 'You have no notifications yet. Updates from your care circles will appear here.'}
        </article>
      )}
      <PageMore data={list} disabled={p.disabled} />
    </div>
  );
}
