import { safeHandler } from './safe-handler';
import { useWording } from './app-mode-store';
import { useState } from 'react';
import { PageMore, manager, run, title, usePage, type CareProps as Props } from './care-common';
import type { Group, Notification, Timeline } from './api-types';
import { pageReader } from './api-response';
import { ListControls } from './ListControls';
import { rangeBounds } from './date-limits.mts';
import { todayIn } from './medication-rules.mts';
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
const eventLabels: Record<string, string> = {
  GROUP_CREATED: 'Care circle created',
  MEMBER_JOINED: 'Member joined',
  MEMBER_REMOVED: 'Member removed',
  TASK_COMPLETED: 'Handover completed',
  TASK_CORRECTED: 'Handover outcome corrected',
  DOCUMENT_UPLOADED: 'Document uploaded',
  MEDICATION_STARTED: 'Medicine added',
  MEDICATION_UPDATED: 'Medicine updated',
  MEDICATION_STOPPED: 'Medicine stopped',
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
  MEDICATION: 'Medicine',
  DOSE: 'Dose',
  DOCUMENT: 'Document',
  TIMELINE: 'Timeline note',
  NOTIFICATION: 'Notification',
};
/**
 * The "From" and "To" days of a history list. Nothing in a history is dated after today (in
 * the care circle's time zone), and the two days cannot be chosen the wrong way round.
 */
function dateRangeFields(zone: string, filters: ListFilters) {
  const { fromDay = '', toDay = '' } = filters.values;
  const bounds = rangeBounds('todayOrPast', todayIn(zone), fromDay, toDay);
  return [
    { kind: 'date', key: 'fromDay', label: 'From', bounds: bounds.from },
    { kind: 'date', key: 'toDay', label: 'To', bounds: bounds.to },
  ] as const;
}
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
          ...dateRangeFields(p.group.timezone, filters),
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
            ...dateRangeFields(p.group.timezone, filters),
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
