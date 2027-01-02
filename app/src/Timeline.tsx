// The Timeline page: what has happened in the care circle, newest first, gathered under the day
// it happened on the circle's clock. A family member or administrator can add a coordination
// note, in a dialog. Rules for names, days and empty lists are in timeline-rules.mts.
import { useState } from 'react';
import type { Timeline } from './api-types';
import { pageReader } from './api-response';
import { useWording } from './app-mode-store';
import { PageMore, manager, run, usePage, type CareProps } from './care-common';
import { rangeBounds } from './date-limits.mts';
import { ListControls } from './ListControls';
import { emptyFilters, withDayRange, withListQuery, type ListFilters } from './list-query.mts';
import { todayIn } from './medication-rules.mts';
import { safeHandler } from './safe-handler';
import {
  entryActor,
  entryTarget,
  entryTime,
  eventFamily,
  eventLabel,
  eventLabels,
  filterCount,
  groupByDay,
  NOTE_MAX,
  summaryLabel,
  timelineEmpty,
  type EntryTarget,
} from './timeline-rules.mts';
import { EmptyState } from './ui/EmptyState';
import { FilterPanel } from './ui/FilterPanel';
import { Field } from './ui/Field';
import { FormDialog } from './ui/FormDialog';
import { Icon } from './ui/Icon';
import { SkeletonCards } from './ui/Skeleton';

/** The line icon of an entry type; also used where a notification names nobody. */
export function TimelineIcon({ type }: { type: string }) {
  const path = type.startsWith('MEDICATION_')
    ? 'M5 19a6 6 0 0 1 0-8l6-6a6 6 0 0 1 8 8l-6 6a6 6 0 0 1-8 0z M8 8l8 8'
    : type.startsWith('TASK_')
      ? 'M6 3h12v18H6z M9 12l2 2 4-4'
      : type.startsWith('MEMBER_')
        ? 'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M17 8h5'
        : type.startsWith('DOCUMENT_')
          ? 'M7 3h7l4 4v14H7z M14 3v4h4 M10 13h5 M10 17h5'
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

type Props = CareProps & {
  /** Goes to the record an entry is about (a handover, medicine or document), or to Team. */
  onOpen: (target: EntryTarget) => void;
};

function TimelineCard({ p, r, now }: { p: Props; r: Timeline; now: Date }) {
  const family = eventFamily(r.entryType),
    actor = entryActor(r, p.members),
    target = entryTarget(r),
    name = r.sourceTitle || r.title;
  return (
    <li className={'timeline-event timeline-' + family}>
      <div className="timeline-marker">
        <TimelineIcon type={r.entryType} />
      </div>
      <article className="timeline-card">
        <div className="timeline-card-top">
          <div>
            <span className="timeline-category">{eventLabel(r.entryType)}</span>
            {/* A note's title only repeats what it is; its text below is the content. */}
            {(family !== 'note' || !r.summary) && <h4>{r.sourceTitle || r.title}</h4>}
          </div>
          {/* The day is the heading above; the full date and time is there on hover. */}
          <time dateTime={r.occurredAt} title={p.fmt(r.occurredAt)}>
            {entryTime(r.occurredAt, p.group.timezone, now)}
          </time>
        </div>
        {actor && (
          <p className="timeline-actor">
            Recorded by <strong>{actor}</strong>
          </p>
        )}
        {r.summary && (
          <div className="timeline-summary">
            <small>{summaryLabel(family)}</small>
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
        {target && (
          <p className="timeline-open">
            <button
              type="button"
              className="link-action"
              disabled={p.disabled}
              // Named with its entry, so two buttons that read the same are told apart.
              aria-label={target.record ? target.action + ': ' + name : target.action}
              onClick={() => p.onOpen(target)}
            >
              {target.action}
            </button>
          </p>
        )}
      </article>
    </li>
  );
}

/**
 * The "From" and "To" days of the timeline. Nothing in a history is dated after today (in the
 * care circle's time zone), and the two days cannot be chosen the wrong way round.
 */
function dateRangeFields(zone: string, filters: ListFilters) {
  const { fromDay = '', toDay = '' } = filters.values;
  const bounds = rangeBounds('todayOrPast', todayIn(zone), fromDay, toDay);
  return [
    { kind: 'date', key: 'fromDay', label: 'From', bounds: bounds.from },
    { kind: 'date', key: 'toDay', label: 'To', bounds: bounds.to },
  ] as const;
}

/** A coordination note for the timeline; the dialog closes once the server has it. */
function NoteDialog({ p, onClose }: { p: Props; onClose: () => void }) {
  const copy = useWording();
  const [note, setNote] = useState('');
  return (
    <FormDialog
      heading="Add a note to the timeline"
      dirty={note.trim() !== ''}
      close={onClose}
      send={() => run(p, '/groups/' + p.group.id + '/emergency-notes', 'POST', { text: note })}
      confirmLabel="Save note"
      disabled={p.disabled}
      onError={p.onError}
    >
      <Field
        label="Note"
        hint={
          'Everyone in the care circle can read it. Up to ' +
          NOTE_MAX.toLocaleString('en-GB') +
          ' characters.'
        }
      >
        {(control) => (
          <textarea
            {...control}
            required
            rows={5}
            maxLength={NOTE_MAX}
            value={note}
            disabled={p.disabled}
            onChange={(e) => setNote(e.target.value)}
          />
        )}
      </Field>
      <p className="muted">{copy.historyNote}</p>
    </FormDialog>
  );
}

export function CareTimeline(p: Props) {
  const [filters, setFilters] = useState<ListFilters>(emptyFilters),
    [adding, setAdding] = useState(false);
  const list = usePage(
    p,
    withListQuery('/groups/' + p.group.id + '/timeline', withDayRange(filters, p.group.timezone)),
    pageReader('TimelinePage'),
    true,
    // While another filter loads, the entries on screen stay (dimmed) instead of vanishing.
    true,
  );
  const now = new Date(),
    days = groupByDay<Timeline>(list.items, p.group.timezone, now),
    narrowed = filterCount(filters.values),
    canAdd = manager(p);
  const addNote = (label: string, primary: boolean) => (
    <button
      type="button"
      className={primary ? 'primary with-icon' : 'with-icon'}
      disabled={p.disabled}
      onClick={() => setAdding(true)}
    >
      <Icon name="plus" size={18} />
      {label}
    </button>
  );
  const empty = timelineEmpty({ failed: list.failed, filtered: narrowed > 0 });
  return (
    <div className="stack">
      <section className="card timeline-panel">
        <div className="section-head">
          <div>
            <h2>Care timeline</h2>
            <p className="muted">
              What has happened for {p.group.recipient?.name || 'this recipient'}, newest first.
            </p>
          </div>
          {canAdd && addNote('Add a note', true)}
        </div>
        <FilterPanel title="Filter the timeline" count={narrowed}>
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
              ...dateRangeFields(p.group.timezone, filters),
            ]}
          />
        </FilterPanel>
        {!list.settled && !list.items.length ? (
          <SkeletonCards label="Loading the care timeline…" />
        ) : (
          <div
            className={'timeline-days' + (list.settled ? '' : ' refreshing')}
            aria-busy={!list.settled}
          >
            {days.map((day) => (
              <section key={day.day || 'unknown'} className="timeline-day">
                <h3>{day.heading}</h3>
                <ol className="timeline-list">
                  {day.entries.map((r) => (
                    <TimelineCard p={p} r={r} now={now} key={r.id} />
                  ))}
                </ol>
              </section>
            ))}
          </div>
        )}
        {list.settled &&
          !list.items.length &&
          (empty === 'failed' ? (
            <EmptyState
              picture="failed"
              title="The timeline could not be loaded."
              action={
                <button
                  type="button"
                  disabled={p.disabled || list.loading}
                  onClick={safeHandler(p.onError, () => list.load())}
                >
                  Try again
                </button>
              }
            >
              Check the connection.
            </EmptyState>
          ) : empty === 'filtered' ? (
            <EmptyState
              picture="no-match"
              title="Nothing matches these filters."
              action={
                <button type="button" onClick={() => setFilters((f) => ({ ...f, values: {} }))}>
                  Show everything
                </button>
              }
            />
          ) : (
            <EmptyState
              picture="timeline"
              title="Nothing has happened yet."
              action={canAdd ? addNote('Add the first note', false) : undefined}
            >
              Completed handovers, medicine changes, documents and notes will appear here.
            </EmptyState>
          ))}
        {(list.items.length > 0 || list.cursor) && <PageMore data={list} disabled={p.disabled} />}
      </section>
      {adding && canAdd && <NoteDialog p={p} onClose={() => setAdding(false)} />}
    </div>
  );
}
