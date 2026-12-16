// Account setting: opt in to email summaries of in-app notifications.
import React, { useEffect, useRef, useState } from 'react';
import { human, readResponse, type ApiRequest } from './api-response';
import type { NotificationPreferences } from './api-types';
import { useLatestCallback } from './use-latest-callback';

const path = '/account/notification-preferences';

export function NotificationSettings({
  request,
  disabled,
  onError,
}: {
  request: ApiRequest;
  disabled: boolean;
  onError: (message: string) => void;
}) {
  const [saved, setSaved] = useState<NotificationPreferences | null>(null),
    [enabled, setEnabled] = useState(false),
    [scope, setScope] = useState<NotificationPreferences['emailScope']>('ALL'),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('');
  const live = useRef(true);
  function show(p: NotificationPreferences) {
    setSaved(p);
    setEnabled(p.emailEnabled);
    setScope(p.emailScope);
  }
  const load = useLatestCallback(async () => {
    try {
      const p = await readResponse(request, 'NotificationPreferences', path);
      if (live.current) show(p);
    } catch (e) {
      if (live.current)
        onError(e instanceof Error ? human(e.message) : 'Unable to load notification settings');
    }
  });
  useEffect(() => {
    live.current = true;
    void load();
    return () => {
      live.current = false;
    };
  }, [load]);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (disabled || busy) return;
    setBusy(true);
    setNotice('');
    try {
      const p = await readResponse(request, 'NotificationPreferences', path, {
        method: 'PUT',
        body: JSON.stringify({ emailEnabled: enabled, emailScope: scope }),
      });
      if (!live.current) return;
      show(p);
      setNotice(p.emailEnabled ? 'Email notifications are on.' : 'Email notifications are off.');
    } catch (err) {
      if (live.current)
        onError(err instanceof Error ? human(err.message) : 'Unable to save notification settings');
    } finally {
      if (live.current) setBusy(false);
    }
  }
  const changed = !!saved && (saved.emailEnabled !== enabled || saved.emailScope !== scope);
  return (
    <article className="card">
      <h2>Email notifications</h2>
      <p className="muted">
        Get a short email when something new reaches your notification inbox: dose reminders and
        unconfirmed doses, handover reminders, escalations and overdue handovers. Emails name the
        kind of event only, never people or health details, and arrive within about 10–20 minutes.
        Reminder delivery is not guaranteed; the inbox stays the record.
      </p>
      {!saved ? (
        <p>Loading…</p>
      ) : (
        <form className="group-form" onSubmit={(e) => void save(e)}>
          {!saved.emailDeliverable && (
            <p className="muted" role="note">
              Email cannot reach this account yet: this pilot either has no email sender set up, or
              your verified address is not on its invite list. Your choice is saved and takes effect
              when email becomes available.
            </p>
          )}
          <label className="inline-check">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            Email me about new notifications
          </label>
          <label>
            Which notifications
            <select
              value={scope}
              disabled={!enabled}
              onChange={(e) =>
                setScope(e.target.value === 'HIGH_PRIORITY' ? 'HIGH_PRIORITY' : 'ALL')
              }
            >
              <option value="ALL">All notifications</option>
              <option value="HIGH_PRIORITY">High-priority alerts only</option>
            </select>
          </label>
          <button className="primary" disabled={disabled || busy || !changed}>
            Save email settings
          </button>
          {notice && <p role="status">{notice}</p>}
        </form>
      )}
    </article>
  );
}
