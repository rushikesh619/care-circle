// The Medications page. "Doses" is the day: what is due, by part of the day, with how far along
// it is. "Week" is the last seven days, a box a day for each medicine (DoseWeek.tsx). "Medicines"
// is what has been prescribed. The one dialog or panel that is open lives
// here, so a refresh of the lists never throws away what someone is typing. `OfflineDoses` is
// the same day from the last synced records, for when there is no connection.
import { useEffect, useId, useState } from 'react';
import { useLatestCallback } from './use-latest-callback';
import type { Dose, Medication, Member } from './api-types';
import { pageReader, readResponse, type RequestBody } from './api-response';
import {
  PageMore,
  manager,
  run,
  useFocusedRecord,
  usePage,
  useSettling,
  type CareProps,
} from './care-common';
import { dayBounds } from './date-limits.mts';
import { DoseCard, PlannedDoseCard } from './DoseCard';
import { DoseWeek } from './DoseWeek';
import { CorrectDoseDialog, RecordDoseDialog } from './DoseDialogs';
import { entryForDose, type DoseAck, type QueuedDose } from './dose-queue-rules.mts';
import { ListControls } from './ListControls';
import { filtersSet, withListQuery, type ListFilters } from './list-query.mts';
import {
  dayProgress,
  dayTitle,
  groupByDayPart,
  longDay,
  nextDueId,
  shiftDay,
  todayIn,
} from './medication-rules.mts';
import { MedicineCard, type MedicineAction } from './MedicineCard';
import { AsNeededDialog, StopMedicineDialog } from './MedicineDialogs';
import { MedicineForm } from './MedicineForm';
import { safeHandler } from './safe-handler';
import { EmptyState } from './ui/EmptyState';
import { FilterPanel } from './ui/FilterPanel';
import { Icon } from './ui/Icon';
import { SkeletonCards } from './ui/Skeleton';

type View = 'doses' | 'week' | 'medicines';
const viewLabels: Record<View, string> = { doses: 'Doses', week: 'Week', medicines: 'Medicines' };
type Open =
  | { kind: 'record'; dose: Dose; next: 'TAKEN' | 'SKIPPED' }
  | { kind: 'correct'; dose: Dose }
  | { kind: 'create' }
  | { kind: MedicineAction; medicine: Medication };

const doseDefaults: ListFilters = { sort: 'oldest', values: {} },
  medicineDefaults: ListFilters = { sort: 'newest', values: { isActive: 'true' } };
const canRecord = (d: Dose) =>
  d.doseType === 'SCHEDULED' && (d.status === 'SCHEDULED' || d.status === 'MISSED');

export function Medications(
  p: CareProps & {
    /** Open on the "Add medicine" form (asked for from Overview's getting-started list). */
    startCreate?: boolean;
    /** Called once that has been done, so it is not repeated on a later visit. */
    onStarted?: () => void;
    /** A medicine to show first, opened from the timeline or by its address. */
    focusMedicineId?: string;
    /** `gone`: it could not be read (no longer there, or no longer this person's to see). */
    onFocusClosed?: (gone?: boolean) => void;
  },
) {
  const ids = useId();
  const zone = p.group.timezone,
    today = todayIn(zone);
  // A screen opened to add a medicine starts on the list the new one will join.
  const [view, setView] = useState<View>(
      p.startCreate || p.focusMedicineId ? 'medicines' : 'doses',
    ),
    [open, setOpen] = useState<Open | null>(p.startCreate ? { kind: 'create' } : null),
    [date, setDate] = useState(today),
    [doseFilters, setDoseFilters] = useState<ListFilters>(doseDefaults),
    [medicineFilters, setMedicineFilters] = useState<ListFilters>(medicineDefaults);
  const base = '/groups/' + p.group.id,
    // The day is always shown in time order, so only the filters go to the server.
    logs = usePage(
      p,
      withListQuery(base + '/medication-logs?date=' + date, {
        sort: 'newest',
        values: doseFilters.values,
      }),
      pageReader('DosePage'),
      true,
      // Another day or filter keeps the doses on screen, dimmed, until the new ones arrive.
      true,
    ),
    // Doses are created a week ahead; for a later day the server works out the rest from the
    // medicines. They have no status yet, so a status filter leaves them out.
    planned = usePage(
      p,
      date > today && !doseFilters.values.status
        ? withListQuery(base + '/planned-doses?date=' + date, {
            sort: 'newest',
            values: doseFilters.values,
          })
        : '',
      pageReader('PlannedDosePage'),
      true,
      true,
    ),
    meds = usePage(
      p,
      withListQuery(base + '/medications', medicineFilters),
      pageReader('MedicationPage'),
      true,
      true,
    );
  const { isSettling, mark } = useSettling();
  const started = useLatestCallback(() => p.onStarted?.());
  useEffect(() => {
    if (p.startCreate) started();
  }, [p.startCreate, started]);
  // The medicine a timeline entry or an address pointed at: shown on the Medicines view.
  const focused = useFocusedRecord(
    p,
    p.focusMedicineId,
    (id) => readResponse(p.request, 'Medication', '/medications/' + id),
    'That medicine is no longer available to you.',
    () => p.onFocusClosed?.(true),
  );
  useEffect(() => {
    if (p.focusMedicineId) setView('medicines');
  }, [p.focusMedicineId]);
  const otherMedicines = p.focusMedicineId
    ? meds.items.filter((m) => m.id !== p.focusMedicineId)
    : meds.items;
  const close = () => setOpen(null);
  // The newest copy of a record: a dialog opened on it keeps working on the latest version.
  const latestDose = (d: Dose) => logs.items.find((x) => x.id === d.id) ?? d,
    latestMedicine = (m: Medication) =>
      (focused?.id === m.id ? focused : meds.items.find((x) => x.id === m.id)) ?? m;
  const medicineCard = (m: Medication) => (
    <MedicineCard
      key={m.id}
      p={p}
      m={m}
      settling={isSettling(m)}
      onAction={(kind) => setOpen({ kind, medicine: m })}
    />
  );
  async function doseAct(d: Dose, suffix: string, body?: RequestBody) {
    const version = d.version;
    const ok = await run(p, '/medication-logs/' + d.id + suffix, 'POST', body, version);
    if (ok) mark(d.id, version);
    return ok;
  }
  async function medicineAct(m: Medication, suffix: string, method: string, body: RequestBody) {
    const version = m.version;
    const ok = await run(p, '/medications/' + m.id + suffix, method, body, version);
    if (ok) mark(m.id, version);
    return ok;
  }
  async function create(body: RequestBody) {
    const ok = await run(p, base + '/medications', 'POST', body);
    // The new medicine is in the other list; show it.
    if (ok) setView('medicines');
    return ok;
  }
  const filtered = filtersSet(doseFilters, doseDefaults),
    filterCount = Object.values(doseFilters.values).filter(Boolean).length,
    progress = dayProgress(logs.items),
    nextId = date === today ? nextDueId(logs.items) : null,
    plannedDoses = planned.settled ? planned.items : [],
    daySettled = logs.settled && planned.settled,
    dayEmpty = !logs.items.length && !plannedDoses.length,
    groups = groupByDayPart([...logs.items, ...plannedDoses], zone);
  function doseCard(d: Dose) {
    const queued = entryForDose(p.queue ?? [], d.id),
      waiting = p.disabled || isSettling(d),
      claim = d.claim && Date.parse(d.claim.expiresAt) > Date.now() ? d.claim : null,
      corrects = manager(p) && (d.status === 'TAKEN' || d.status === 'SKIPPED');
    return (
      <DoseCard
        key={d.id}
        d={d}
        zone={zone}
        members={p.members}
        me={p.me}
        fmt={p.fmt}
        queued={queued}
        onReview={p.onReview}
        next={d.id === nextId}
        settling={isSettling(d)}
      >
        {/* An offline action waiting to sync (or needing review) replaces every button. */}
        {queued ? null : canRecord(d) ? (
          <>
            <button
              type="button"
              className="primary"
              disabled={waiting}
              onClick={() => setOpen({ kind: 'record', dose: d, next: 'TAKEN' })}
            >
              Taken
            </button>
            <button
              type="button"
              disabled={waiting}
              onClick={() => setOpen({ kind: 'record', dose: d, next: 'SKIPPED' })}
            >
              Skipped
            </button>
            {!claim && (
              <button
                type="button"
                className="quiet"
                disabled={waiting}
                onClick={safeHandler(p.onError, () => doseAct(d, '/claim'))}
              >
                I&apos;ll give this
              </button>
            )}
            {claim && claim.userId === p.me && (
              <button
                type="button"
                className="quiet"
                disabled={waiting}
                onClick={safeHandler(p.onError, () => doseAct(d, '/release'))}
              >
                I can&apos;t after all
              </button>
            )}
          </>
        ) : corrects ? (
          <button
            type="button"
            className="quiet"
            disabled={waiting}
            onClick={() => setOpen({ kind: 'correct', dose: d })}
          >
            Correct record
          </button>
        ) : null}
      </DoseCard>
    );
  }
  function dialog() {
    if (!open) return null;
    const common = { disabled: p.disabled, onError: p.onError, close };
    switch (open.kind) {
      case 'record': {
        const d = latestDose(open.dose);
        return (
          <RecordDoseDialog
            {...common}
            dose={d}
            next={open.next}
            me={p.me}
            members={p.members}
            zone={zone}
            record={(ack) => doseAct(d, '/ack', ack)}
          />
        );
      }
      case 'correct': {
        const d = latestDose(open.dose);
        return (
          <CorrectDoseDialog
            {...common}
            dose={d}
            correct={(body) => doseAct(d, '/correct', body)}
          />
        );
      }
      case 'create':
        return <MedicineForm p={p} save={create} close={close} />;
      case 'edit': {
        const m = latestMedicine(open.medicine);
        return (
          <MedicineForm
            p={p}
            medicine={m}
            save={(body) => medicineAct(m, '', 'PATCH', body)}
            close={close}
          />
        );
      }
      case 'stop': {
        const m = latestMedicine(open.medicine);
        return (
          <StopMedicineDialog
            {...common}
            medicine={m}
            stop={(reason) => medicineAct(m, '/stop', 'PATCH', { reason })}
          />
        );
      }
      case 'asNeeded': {
        const m = latestMedicine(open.medicine);
        return (
          <AsNeededDialog
            {...common}
            medicine={m}
            record={() =>
              medicineAct(m, '/prn-logs', 'POST', {
                actedAt: new Date().toISOString(),
                warningAcknowledged: true,
              })
            }
          />
        );
      }
      default:
        return null;
    }
  }
  const newMedicine = (label: string) => (
    <button
      type="button"
      className="primary with-icon"
      disabled={p.disabled}
      onClick={() => setOpen({ kind: 'create' })}
    >
      <Icon name="plus" size={18} />
      {label}
    </button>
  );
  return (
    <div className="stack medications">
      <nav className="view-tabs" aria-label="Medication views">
        {(['doses', 'week', 'medicines'] as const).map((v) => (
          <button
            key={v}
            type="button"
            aria-current={view === v ? 'true' : undefined}
            onClick={() => setView(v)}
          >
            {viewLabels[v]}
          </button>
        ))}
      </nav>
      {view === 'doses' ? (
        <>
          <article className="card day-head">
            <div className="section-head">
              <div>
                <h2>{dayTitle(date, today)}</h2>
                <p className="muted day-date">
                  {longDay(date)} · {zone} time
                </p>
              </div>
              <div className="day-nav" role="group" aria-label="Choose the day">
                <button type="button" onClick={() => setDate(shiftDay(date, -1))}>
                  Previous day
                </button>
                <button type="button" disabled={date === today} onClick={() => setDate(today)}>
                  Today
                </button>
                <button type="button" onClick={() => setDate(shiftDay(date, 1))}>
                  Next day
                </button>
                <label className="day-pick">
                  Date
                  <input
                    type="date"
                    {...dayBounds('any', today)}
                    required
                    value={date}
                    onChange={(e) => {
                      if (e.target.value) setDate(e.target.value);
                    }}
                  />
                </label>
              </div>
            </div>
            {progress.total > 0 && !filtered && !logs.cursor && !plannedDoses.length && (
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
            )}
            <FilterPanel title="Filter doses" count={filterCount} wide="folded">
              <ListControls
                label="Filter doses"
                value={doseFilters}
                onChange={setDoseFilters}
                defaults={doseDefaults}
                sort={false}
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
                    label: 'Medicine',
                    allLabel: 'All medicines',
                    options: meds.items.map((m) => ({ value: m.id, label: m.name })),
                  },
                ]}
              />
            </FilterPanel>
          </article>
          {!daySettled && dayEmpty ? (
            <SkeletonCards label="Loading doses…" />
          ) : (
            <div className={'dose-day' + (daySettled ? '' : ' refreshing')} aria-busy={!daySettled}>
              {groups.map((g) => (
                <section key={g.part} className="dose-group" aria-labelledby={ids + g.part}>
                  <h3 id={ids + g.part}>{g.label}</h3>
                  {g.doses.map((d) =>
                    'id' in d ? (
                      doseCard(d)
                    ) : (
                      <PlannedDoseCard key={d.medicationId + d.scheduledAt} d={d} zone={zone} />
                    ),
                  )}
                </section>
              ))}
            </div>
          )}
          {daySettled && dayEmpty && (
            <article className="card">
              {logs.failed || planned.failed ? (
                <EmptyState picture="failed" title="Doses could not be loaded.">
                  Check the connection, then select Refresh.
                </EmptyState>
              ) : filtered ? (
                <EmptyState
                  picture="no-match"
                  title="No doses match these filters."
                  action={
                    <button type="button" onClick={() => setDoseFilters(doseDefaults)}>
                      Show all doses
                    </button>
                  }
                />
              ) : (
                <EmptyState
                  picture="doses"
                  title="No doses on this day."
                  action={manager(p) ? newMedicine('Add a medicine') : undefined}
                >
                  Doses appear here from the medicines recorded for {p.group.recipient.name}.
                </EmptyState>
              )}
            </article>
          )}
          <PageMore data={logs} disabled={p.disabled} />
        </>
      ) : view === 'week' ? (
        <DoseWeek
          p={p}
          onOpenDay={(day) => {
            setDate(day);
            setView('doses');
          }}
        />
      ) : (
        <>
          {p.focusMedicineId && (
            <section className="focus-panel" aria-label="Medicine opened from a link">
              <div className="section-head">
                <h2>Opened from a link</h2>
                <button type="button" onClick={() => p.onFocusClosed?.()}>
                  Show all medicines
                </button>
              </div>
              {focused ? (
                medicineCard(focused)
              ) : (
                <article className="card">Loading medicine…</article>
              )}
            </section>
          )}
          <article className="card">
            <div className="section-head">
              <h2>Medicines</h2>
              {manager(p) && newMedicine('New medicine')}
            </div>
            <ListControls
              label="Filter and sort medicines"
              value={medicineFilters}
              onChange={setMedicineFilters}
              defaults={medicineDefaults}
              fields={[
                { kind: 'search', key: 'q', label: 'Search name', placeholder: 'Medicine name' },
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
          </article>
          {!meds.settled && !meds.items.length ? (
            <SkeletonCards label="Loading medicines…" />
          ) : (
            <div
              className={'medicine-list' + (meds.settled ? '' : ' refreshing')}
              aria-busy={!meds.settled}
            >
              {otherMedicines.map(medicineCard)}
            </div>
          )}
          {meds.settled && !meds.items.length && (
            <article className="card">
              {meds.failed ? (
                <EmptyState picture="failed" title="Medicines could not be loaded.">
                  Check the connection, then select Refresh.
                </EmptyState>
              ) : filtersSet(medicineFilters, medicineDefaults) ? (
                <EmptyState
                  picture="no-match"
                  title="No medicines match these filters."
                  action={
                    <button type="button" onClick={() => setMedicineFilters(medicineDefaults)}>
                      Show active medicines
                    </button>
                  }
                />
              ) : (
                <EmptyState
                  picture="medicines"
                  title="No medicines recorded yet."
                  action={manager(p) ? newMedicine('Add the first medicine') : undefined}
                >
                  {manager(p)
                    ? 'Add each medicine as the prescription gives it; its doses then appear under Doses.'
                    : 'An admin or family member adds the medicines.'}
                </EmptyState>
              )}
            </article>
          )}
          <PageMore data={meds} disabled={p.disabled} />
        </>
      )}
      {dialog()}
    </div>
  );
}

/** Offline dose tracker: today's doses from the last confirmed snapshot. */
export function OfflineDoses({
  doses,
  members,
  zone,
  fmt,
  syncedAt,
  me,
  queue,
  canRecord: canSave,
  onRecord,
  onReview,
  onError,
}: {
  doses: Dose[];
  members: Member[];
  /** The care circle's time zone. */
  zone: string;
  fmt: (v: unknown) => string;
  syncedAt: string;
  me: string;
  queue: QueuedDose[];
  /** False when this browser cannot store offline actions or another action is being saved. */
  canRecord: boolean;
  /** Saves the action on this device; resolves true once it is stored. */
  onRecord: (d: Dose, ack: DoseAck) => Promise<boolean>;
  onReview: () => void;
  onError: (message: string) => void;
}) {
  const ids = useId();
  const [open, setOpen] = useState<{ dose: Dose; next: 'TAKEN' | 'SKIPPED' } | null>(null);
  const groups = groupByDayPart(doses, zone);
  return (
    <section className="stack medications">
      <h2>Dose tracker</h2>
      <p className="muted" role="status">
        Offline copy of today&apos;s doses from {syncedAt}. Someone else may have recorded a dose
        since then. Taken and Skipped are saved on this device and sent when you reconnect.
      </p>
      {groups.length ? (
        <div className="dose-day">
          {groups.map((g) => (
            <section key={g.part} className="dose-group" aria-labelledby={ids + g.part}>
              <h3 id={ids + g.part}>{g.label}</h3>
              {g.doses.map((d) => {
                const queued = entryForDose(queue, d.id);
                return (
                  <DoseCard
                    key={d.id}
                    d={d}
                    zone={zone}
                    members={members}
                    me={me}
                    fmt={fmt}
                    queued={queued}
                    onReview={onReview}
                    offline
                  >
                    {!queued && canRecord(d) ? (
                      <>
                        <button
                          type="button"
                          className="primary"
                          disabled={!canSave}
                          onClick={() => setOpen({ dose: d, next: 'TAKEN' })}
                        >
                          Taken
                        </button>
                        <button
                          type="button"
                          disabled={!canSave}
                          onClick={() => setOpen({ dose: d, next: 'SKIPPED' })}
                        >
                          Skipped
                        </button>
                      </>
                    ) : null}
                  </DoseCard>
                );
              })}
            </section>
          ))}
        </div>
      ) : (
        <p>No doses for today in the last snapshot.</p>
      )}
      {open && (
        <RecordDoseDialog
          dose={open.dose}
          next={open.next}
          me={me}
          members={members}
          zone={zone}
          disabled={!canSave}
          onError={onError}
          record={(ack) => onRecord(open.dose, ack)}
          close={() => setOpen(null)}
        />
      )}
    </section>
  );
}
