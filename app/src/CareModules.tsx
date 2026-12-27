import { safeHandler } from './safe-handler';
import { useState } from 'react';
import { PageMore, title, usePage, type CareProps as Props } from './care-common';
import type { Group, Notification } from './api-types';
import { pageReader } from './api-response';
import { ListControls } from './ListControls';
import { emptyFilters, withListQuery, type ListFilters } from './list-query.mts';
import {
  groupNotifications,
  notificationInitial,
  notificationTarget,
  notificationText,
  timeAgo,
  type NotificationTarget,
} from './notification-text.mts';
import { readAll, readOne } from './notification-actions';
import { TimelineIcon } from './Timeline';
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
