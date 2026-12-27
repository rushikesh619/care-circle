// The Week view on Medications (UI/UX step 26): the last seven days, one card per medicine with a
// box for each day that shows its doses as marks. One request (`dose-summary`) holds the whole
// week; "Earlier" and "Later" move by seven days. Pressing a day opens it on the Doses view.
import { useEffect, useRef, useState } from 'react';
import type { DoseSummary } from './api-types';
import { readResponse } from './api-response';
import { title, type CareProps } from './care-common';
import {
  canGoLater,
  dayBox,
  dayDescription,
  markLegend,
  shiftWeek,
  weekProgress,
  weekTitle,
  type Mark,
} from './dose-week-rules.mts';
import { todayIn } from './medication-rules.mts';
import { useLatestCallback } from './use-latest-callback';
import { EmptyState } from './ui/EmptyState';
import { SkeletonCards } from './ui/Skeleton';

/**
 * The week ending on `end`. It is read again with every fresh set of records (`p.stamp`), so a
 * dose recorded elsewhere shows here too. While another week loads, the one on screen stays,
 * dimmed.
 */
function useWeek(p: CareProps, end: string) {
  const [week, setWeek] = useState<DoseSummary | null>(null),
    [loading, setLoading] = useState(true),
    [failed, setFailed] = useState(false);
  const seq = useRef(0);
  const path = '/groups/' + p.group.id + '/dose-summary?end=' + end;
  const load = useLatestCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    try {
      const answer = await readResponse(p.request, 'DoseSummary', path);
      if (n !== seq.current) return;
      setWeek(answer);
      setFailed(false);
    } catch (e) {
      if (n !== seq.current) return;
      setWeek(null);
      setFailed(true);
      p.onError(e instanceof Error ? title(e.message) : 'Unable to load records');
    } finally {
      if (n === seq.current) setLoading(false);
    }
  });
  useEffect(() => {
    const sequence = seq;
    void load();
    return () => {
      sequence.current++;
    };
  }, [path, p.stamp, load]);
  return { week, loading, failed, retry: load };
}

function WeekMark({ mark }: { mark: Mark }) {
  return <span className={'week-mark mark-' + mark.toLowerCase()} aria-hidden="true" />;
}

export function DoseWeek({ p, onOpenDay }: { p: CareProps; onOpenDay: (date: string) => void }) {
  const today = todayIn(p.group.timezone);
  const [end, setEnd] = useState(today);
  const { week, loading, failed, retry } = useWeek(p, end);
  // The week on screen: while another week loads, the previous one stays.
  const shown = week;
  const progress = shown ? weekProgress(shown.days, shown.today) : null;
  return (
    <>
      <article className="card week-head">
        <div className="section-head">
          <h2>{shown ? weekTitle(shown.start, shown.end, shown.today) : 'Last 7 days'}</h2>
          <div className="day-nav" role="group" aria-label="Choose the week">
            <button type="button" onClick={() => setEnd(shiftWeek(end, -1))}>
              Earlier
            </button>
            <button
              type="button"
              disabled={!canGoLater(end, today)}
              onClick={() => setEnd(shiftWeek(end, 1))}
            >
              Later
            </button>
          </div>
        </div>
        {progress && (
          <div className="day-progress">
            {progress.total > 0 && (
              <progress
                className="progress-bar"
                max={progress.total}
                value={progress.taken}
                aria-label={'Doses taken in these seven days: ' + progress.text}
              />
            )}
            <p className="day-progress-text">{progress.text}</p>
          </div>
        )}
        <ul className="week-legend" aria-label="What the marks mean">
          {markLegend.map(({ mark, label }) => (
            <li key={mark}>
              <WeekMark mark={mark} />
              {label}
            </li>
          ))}
          {progress && progress.asNeeded > 0 && (
            <li>
              <span className="week-asneeded" aria-hidden="true">
                +1
              </span>
              As needed
            </li>
          )}
        </ul>
        {shown?.truncated && (
          <p className="muted">
            This week has more doses than one page can show; some are left out. The Doses view lists
            every dose of a day.
          </p>
        )}
      </article>
      {!shown && loading ? (
        <SkeletonCards label="Loading the week…" />
      ) : failed ? (
        <article className="card">
          <EmptyState
            picture="failed"
            title="The week could not be loaded."
            action={
              <button type="button" onClick={() => void retry()}>
                Try again
              </button>
            }
          >
            Check the connection, then try again.
          </EmptyState>
        </article>
      ) : shown && !shown.medications.length ? (
        <article className="card">
          <EmptyState picture="doses" title="No medicines in these seven days.">
            A medicine added on the Medicines view shows here with its doses.
          </EmptyState>
        </article>
      ) : (
        shown && (
          <div className={'week-list' + (loading ? ' refreshing' : '')} aria-busy={loading}>
            {shown.medications.map((m) => (
              <article className="card week-medicine" key={m.medicationId}>
                <div className="week-medicine-head">
                  <h3>
                    {m.name} {m.dosage}
                  </h3>
                  {!m.isActive && <span className="status tone-neutral">Stopped</span>}
                </div>
                <p className="muted">{m.instructions}</p>
                <ol className="week-days">
                  {m.days.map((d) => {
                    const box = dayBox(d.date);
                    return (
                      <li key={d.date}>
                        <button
                          type="button"
                          className="week-day"
                          aria-current={d.date === shown.today ? 'date' : undefined}
                          aria-label={dayDescription(m.name, d.date, d.marks, d.asNeeded)}
                          onClick={() => onOpenDay(d.date)}
                        >
                          <span className="week-day-name" aria-hidden="true">
                            {box.weekday}
                          </span>
                          <strong aria-hidden="true">{box.day}</strong>
                          <span className="week-marks" aria-hidden="true">
                            {d.marks.map((mark, i) => (
                              <WeekMark key={i} mark={mark} />
                            ))}
                            {d.asNeeded > 0 && <span className="week-asneeded">+{d.asNeeded}</span>}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </article>
            ))}
          </div>
        )
      )}
      <p className="muted week-hint">Press a day to open its doses.</p>
    </>
  );
}
