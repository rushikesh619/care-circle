// Header bell: the unread count, and a panel with the latest updates. The full list with filters
// stays on the Notifications page.
import { useRef, useState } from 'react';
import { readResponse } from './api-response';
import type { Group, Notification } from './api-types';
import { readAll, readOnOpen, type NotificationReader } from './notification-actions';
import {
  groupNotifications,
  notificationInitial,
  notificationTarget,
  notificationText,
  timeAgo,
  unreadBadge,
  unreadLabel,
  type NotificationTarget,
} from './notification-text.mts';
import { safeHandler } from './safe-handler';
import { Dialog } from './ui/Dialog';
import { Icon } from './ui/Icon';

/** How many of the latest notifications the panel asks for. */
export const RECENT_NOTIFICATIONS = 10;

type Props = {
  unread: number;
  /** True while the Notifications page is the one on screen. */
  active: boolean;
  disabled: boolean;
  /** Why the bell cannot be used right now; shown as its tooltip. */
  blocked?: string;
  reader: NotificationReader;
  groups: Group[];
  me: string;
  fmt: (value: unknown) => string;
  /** Goes to the record a notification is about. */
  onOpen: (n: Notification, target: NotificationTarget) => void;
  /** Opens the Notifications page. */
  onSeeAll: () => void;
  /** Called after notifications were marked read, so the count can refresh. */
  onRead: () => void;
  onError: (message: string) => void;
};

export function NotificationBell(p: Props) {
  const [open, setOpen] = useState(false),
    [items, setItems] = useState<Notification[] | null>(null),
    [problem, setProblem] = useState(''),
    [marking, setMarking] = useState(false);
  const seq = useRef(0);
  const badge = unreadBadge(p.unread);

  async function load() {
    const turn = ++seq.current;
    setProblem('');
    setItems(null);
    try {
      const page = await readResponse(
        p.reader.request,
        'NotificationPage',
        '/notifications?limit=' + RECENT_NOTIFICATIONS,
      );
      if (seq.current === turn) setItems(page.items);
    } catch {
      if (seq.current === turn) setProblem('Your notifications could not be loaded.');
    }
  }
  function show() {
    setOpen(true);
    void load();
  }
  function close() {
    seq.current++;
    setOpen(false);
  }
  async function markAll() {
    if (marking) return;
    setMarking(true);
    setProblem('');
    try {
      await readAll(p.reader.request);
      p.onRead();
      await load();
    } catch {
      setProblem('Notifications could not be marked as read. Try again.');
    } finally {
      setMarking(false);
    }
  }
  async function openEntry(n: Notification, target: NotificationTarget, unreadInGroup: number) {
    // Closed first: the page behind the panel is where the record, or any message, appears.
    close();
    try {
      if (!(await readOnOpen(p.reader, n, unreadInGroup))) return;
    } catch {
      p.onError('That notification could not be opened. Try again from Notifications.');
      return;
    }
    p.onRead();
    p.onOpen(n, target);
  }
  const entries = items ? groupNotifications(items) : [];
  return (
    <>
      <button
        type="button"
        className={'icon-button bell' + (p.active ? ' bell-active' : '')}
        aria-label="Recent notifications"
        aria-describedby={badge ? 'bell-unread' : undefined}
        title={p.blocked || undefined}
        disabled={p.disabled}
        onClick={show}
      >
        <Icon name="bell" size={22} />
        {badge && (
          <span className="bell-badge" aria-hidden="true">
            {badge}
          </span>
        )}
      </button>
      {badge && (
        <span id="bell-unread" className="visually-hidden">
          {unreadLabel(p.unread)}
        </span>
      )}
      {open && (
        <Dialog title="Recent notifications" variant="drawer" busy={marking} onClose={close}>
          {problem && (
            <div className="error" role="alert">
              <p>{problem}</p>
              {!items && (
                <button type="button" onClick={safeHandler(p.onError, load)}>
                  Try again
                </button>
              )}
            </div>
          )}
          {!items && !problem && (
            <p className="muted" role="status">
              Loading your notifications…
            </p>
          )}
          {items && !entries.length && (
            <p className="recent-empty">
              You have no notifications yet. Updates from your care circles will appear here.
            </p>
          )}
          {entries.length > 0 && (
            <ul className="recent-list">
              {entries.map(({ head: n, earlier }) => {
                const text = notificationText(n, p.me),
                  target = notificationTarget(n),
                  unreadInGroup = [n, ...earlier].filter((x) => x.state === 'UNREAD').length,
                  ago = timeAgo(n.createdAt),
                  circle = p.groups.find((g) => g.id === n.groupId)?.name;
                const body = (
                  <>
                    <span className="avatar" aria-hidden="true">
                      {notificationInitial(n) || <Icon name="bell" size={18} />}
                    </span>
                    <span className="recent-text">
                      <strong>{text.title}</strong>
                      {text.detail && <span>{text.detail}</span>}
                      <small>
                        {[
                          unreadInGroup ? 'Unread' : '',
                          circle,
                          ago || p.fmt(n.createdAt),
                          earlier.length === 1
                            ? '1 earlier update'
                            : earlier.length
                              ? earlier.length + ' earlier updates'
                              : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    </span>
                  </>
                );
                return (
                  <li key={n.id} className={unreadInGroup ? 'recent-unread' : undefined}>
                    {target ? (
                      <button
                        type="button"
                        className="recent-entry"
                        disabled={marking}
                        onClick={safeHandler(p.onError, () => openEntry(n, target, unreadInGroup))}
                      >
                        {body}
                      </button>
                    ) : (
                      <div className="recent-entry">{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <div className="actions ui-dialog-actions">
            {items && items.some((n) => n.state === 'UNREAD') && (
              <button type="button" disabled={marking} onClick={safeHandler(p.onError, markAll)}>
                Mark all as read
              </button>
            )}
            <button
              type="button"
              className="primary"
              disabled={marking}
              onClick={() => {
                close();
                p.onSeeAll();
              }}
            >
              See all notifications
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
