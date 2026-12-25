// The Handovers page: the list with its filters, and the one panel or dialog that is open. The
// open form lives here, keyed by the handover's id, so a refresh of the list (every snapshot)
// never throws away what someone is typing.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Task } from './api-types';
import { pageReader, readResponse, type RequestBody } from './api-response';
import { PageMore, manager, run, usePage, type CareProps } from './care-common';
import { HandoverCard } from './HandoverCard';
import type { HandoverAction } from './handover-card-rules.mts';
import { HandoverDetails } from './HandoverDetails';
import { AssignDialog, OutcomeDialog, ReasonDialog, type Act } from './HandoverDialogs';
import { HandoverForm } from './HandoverForm';
import { enumLabel } from './list-query.mts';
import {
  defaultTaskFilters,
  filtersActive,
  parseTaskSort,
  taskListQuery,
  taskSortLabels,
  type TaskListFilters,
} from './task-list-query.mts';
import { EmptyState } from './ui/EmptyState';
import { Icon } from './ui/Icon';
import { SkeletonCards } from './ui/Skeleton';
import { useLatestCallback } from './use-latest-callback';

type Open = { kind: 'create' } | { kind: HandoverAction | 'details'; task: Task };

/**
 * Handovers whose last action was confirmed but whose refreshed copy has not arrived. Until it
 * does (or 20 seconds pass) that card's actions wait instead of sending a stale version; the
 * rest of the screen stays usable.
 */
function useSettling() {
  const [settling, setSettling] = useState<Record<string, number>>({});
  const timers = useRef(new Set<number>());
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((timer) => clearTimeout(timer));
  }, []);
  const mark = useCallback((id: string, version: number) => {
    setSettling((all) => ({ ...all, [id]: version }));
    const timer = window.setTimeout(() => {
      timers.current.delete(timer);
      setSettling((all) => {
        if (all[id] !== version) return all;
        const rest = { ...all };
        delete rest[id];
        return rest;
      });
    }, 20000);
    timers.current.add(timer);
  }, []);
  return { isSettling: (t: Task) => settling[t.id] === t.version, mark };
}

/**
 * The handover a notification pointed at. It is read again whenever the records change, and
 * `gone` runs with a message when it can no longer be read.
 */
function useFocusedTask(p: CareProps, taskId: string | undefined, gone: () => void) {
  const [task, setTask] = useState<Task | null>(null);
  const goneLatest = useLatestCallback(gone),
    read = useLatestCallback((id: string) => readResponse(p.request, 'Task', '/tasks/' + id)),
    fail = useLatestCallback(p.onError);
  useEffect(() => {
    if (!taskId) {
      setTask(null);
      return undefined;
    }
    let active = true;
    read(taskId)
      .then((t) => {
        if (active) setTask(t);
      })
      .catch(() => {
        if (!active) return;
        fail('That handover is no longer available to you.');
        goneLatest();
      });
    return () => {
      active = false;
    };
  }, [taskId, p.stamp, read, fail, goneLatest]);
  return task && task.id === taskId ? task : null;
}

export function Handovers(
  p: CareProps & {
    /** A handover to show first, opened from a notification. */
    focusTaskId?: string;
    onFocusClosed?: () => void;
  },
) {
  const [open, setOpen] = useState<Open | null>(null),
    [filters, setFilters] = useState<TaskListFilters>(defaultTaskFilters),
    [filtersShown, setFiltersShown] = useState(false);
  const list = usePage(
    p,
    '/groups/' + p.group.id + '/tasks' + taskListQuery(filters),
    pageReader('TaskPage'),
    true,
    // Changing a filter keeps the cards on screen, dimmed, until the new ones arrive.
    true,
  );
  const { isSettling, mark } = useSettling();
  const focused = useFocusedTask(p, p.focusTaskId, () => p.onFocusClosed?.());
  const set = <K extends keyof TaskListFilters>(k: K, v: TaskListFilters[K]) =>
    setFilters((f) => ({ ...f, [k]: v }));
  const others = p.focusTaskId ? list.items.filter((t) => t.id !== p.focusTaskId) : list.items;
  // The newest copy of a handover: a form opened on it keeps working on the latest version.
  const latest = (t: Task) =>
    (focused?.id === t.id ? focused : list.items.find((x) => x.id === t.id)) ?? t;
  async function act(t: Task, suffix: string, method: string, body: RequestBody) {
    const version = t.version;
    const ok = await run(p, '/tasks/' + t.id + suffix, method, body, version);
    if (ok) mark(t.id, version);
    return ok;
  }
  function choose(t: Task, action: HandoverAction | 'details') {
    // Accepting needs no form: it is sent at once.
    if (action === 'accept')
      void act(t, '/respond', 'POST', {
        assignmentVersion: t.assignmentVersion,
        action: 'ACCEPT',
      });
    else setOpen({ kind: action, task: t });
  }
  const close = () => setOpen(null);
  const card = (t: Task) => (
    <HandoverCard
      key={t.id + ':' + t.assignmentVersion}
      p={p}
      t={t}
      settling={isSettling(t)}
      onAction={(action) => choose(t, action)}
    />
  );
  const active = filtersActive(filters),
    activeCount = [
      filters.executionStatus,
      filters.assignmentStatus,
      filters.type,
      filters.assigneeId,
      filters.overdueOnly,
    ].filter(Boolean).length;
  function dialog() {
    if (!open) return null;
    if (open.kind === 'create')
      return (
        <HandoverForm
          p={p}
          save={(body) => run(p, '/groups/' + p.group.id + '/tasks', 'POST', body)}
          close={close}
        />
      );
    const t = latest(open.task),
      send: Act = (suffix, method, body) => act(t, suffix, method, body),
      common = { p, t, act: send, close };
    switch (open.kind) {
      case 'details':
        return <HandoverDetails p={p} t={t} close={close} />;
      case 'edit':
        return (
          <HandoverForm p={p} task={t} save={(body) => act(t, '', 'PATCH', body)} close={close} />
        );
      case 'assign':
        return <AssignDialog {...common} />;
      case 'decline':
      case 'cancel':
      case 'note':
        return <ReasonDialog {...common} mode={open.kind} />;
      case 'complete':
      case 'correct':
        return <OutcomeDialog {...common} mode={open.kind} />;
      default:
        return null;
    }
  }
  return (
    <div className="stack">
      {p.focusTaskId && (
        <section className="focus-panel" aria-label="Handover opened from a notification">
          <div className="section-head">
            <h2>From your notification</h2>
            <button type="button" onClick={() => p.onFocusClosed?.()}>
              Show all handovers
            </button>
          </div>
          {focused ? card(focused) : <article className="card">Loading handover…</article>}
        </section>
      )}
      <article className="card">
        <div className="section-head">
          <h2>Care handovers</h2>
          {manager(p) && (
            <button
              type="button"
              className="primary with-icon"
              disabled={p.disabled}
              onClick={() => setOpen({ kind: 'create' })}
            >
              <Icon name="plus" size={18} />
              New handover
            </button>
          )}
        </div>
        <button
          type="button"
          className="filters-toggle with-icon"
          aria-expanded={filtersShown}
          aria-controls="handover-filters"
          onClick={() => setFiltersShown(!filtersShown)}
        >
          <Icon name="filter" size={18} />
          {activeCount ? 'Filters (' + activeCount + ')' : 'Filters'}
        </button>
        <div
          id="handover-filters"
          className={'list-toolbar collapsible' + (filtersShown ? ' filters-open' : '')}
          role="group"
          aria-label="Filter and sort handovers"
        >
          <label>
            Sort by
            <select
              value={filters.sort}
              onChange={(e) => set('sort', parseTaskSort(e.target.value))}
            >
              {Object.entries(taskSortLabels).map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Status
            <select
              value={filters.executionStatus}
              onChange={(e) => set('executionStatus', e.target.value)}
            >
              <option value="">All</option>
              {['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'].map((v) => (
                <option key={v} value={v}>
                  {enumLabel(v)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Assignment
            <select
              value={filters.assignmentStatus}
              onChange={(e) => set('assignmentStatus', e.target.value)}
            >
              <option value="">All</option>
              {['UNASSIGNED', 'PENDING_ACCEPTANCE', 'ACCEPTED'].map((v) => (
                <option key={v} value={v}>
                  {enumLabel(v)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Type
            <select value={filters.type} onChange={(e) => set('type', e.target.value)}>
              <option value="">All</option>
              {['APPOINTMENT', 'ERRAND', 'LAB_TEST'].map((v) => (
                <option key={v} value={v}>
                  {enumLabel(v)}
                </option>
              ))}
            </select>
          </label>
          {p.group.role !== 'CAREGIVER' && (
            <label>
              Assignee
              <select
                value={filters.assigneeId}
                onChange={(e) => set('assigneeId', e.target.value)}
              >
                <option value="">Anyone</option>
                {p.members
                  .filter((m) => m.role !== 'CARE_RECIPIENT')
                  .map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <label className="inline-check toolbar-check">
            <input
              type="checkbox"
              checked={filters.overdueOnly}
              onChange={(e) => set('overdueOnly', e.target.checked)}
            />
            Overdue only
          </label>
          {active && (
            <button
              type="button"
              onClick={() => setFilters((f) => ({ ...defaultTaskFilters, sort: f.sort }))}
            >
              Clear filters
            </button>
          )}
        </div>
      </article>
      {!list.settled && !list.items.length ? (
        <SkeletonCards label="Loading handovers…" />
      ) : (
        <div
          className={'handover-list' + (list.settled ? '' : ' refreshing')}
          aria-busy={!list.settled}
        >
          {others.map(card)}
        </div>
      )}
      {list.settled && !others.length && (
        <article className="card">
          {list.failed ? (
            <EmptyState icon="alert" title="Handovers could not be loaded.">
              Check the connection, then select Refresh.
            </EmptyState>
          ) : p.focusTaskId ? (
            <EmptyState icon="clipboard" title="No other handovers match this filter." />
          ) : active ? (
            <EmptyState
              icon="filter"
              title="No handovers match these filters."
              action={
                <button
                  type="button"
                  onClick={() => setFilters((f) => ({ ...defaultTaskFilters, sort: f.sort }))}
                >
                  Show all handovers
                </button>
              }
            />
          ) : manager(p) ? (
            <EmptyState
              icon="clipboard"
              title="No handovers yet."
              action={
                <button
                  type="button"
                  className="primary"
                  disabled={p.disabled}
                  onClick={() => setOpen({ kind: 'create' })}
                >
                  Create the first handover
                </button>
              }
            >
              A handover gives a visit, an errand or a lab test to someone in the care circle.
            </EmptyState>
          ) : (
            <EmptyState icon="clipboard" title="No handovers are shared with you yet.">
              They appear here once an admin or family member assigns one to you.
            </EmptyState>
          )}
        </article>
      )}
      <PageMore data={list} disabled={p.disabled} />
      {dialog()}
    </div>
  );
}
