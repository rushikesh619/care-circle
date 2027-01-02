// Account settings for notifications: opt in to email summaries, and, for a care recipient,
// choose between the quiet default and every handover update.
import React, { useEffect, useRef, useState } from 'react';
import { useWording } from './app-mode-store';
import { human, readResponse, type ApiRequest } from './api-response';
import type { NotificationPreferences } from './api-types';
import { useLatestCallback } from './use-latest-callback';

const path = '/account/notification-preferences';

export function NotificationSettings({
  request,
  disabled,
  onError,
  careRecipient = false,
}: {
  request: ApiRequest;
  disabled: boolean;
  onError: (message: string) => void;
  /** The account is the care recipient of at least one circle, so the updates choice applies. */
  careRecipient?: boolean;
}) {
  const copy = useWording();
  const [saved, setSaved] = useState<NotificationPreferences | null>(null),
    [enabled, setEnabled] = useState(false),
    [scope, setScope] = useState<NotificationPreferences['emailScope']>('ALL'),
    [allUpdates, setAllUpdates] = useState(false),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [updatesNotice, setUpdatesNotice] = useState('');
  const live = useRef(true);
  function show(p: NotificationPreferences) {
    setSaved(p);
    setEnabled(p.emailEnabled);
    setScope(p.emailScope);
    setAllUpdates(p.allUpdates === true);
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
  /** Saves the care recipient's choice; the stored email settings are sent back unchanged. */
  async function saveUpdates(e: React.FormEvent) {
    e.preventDefault();
    if (disabled || busy || !saved) return;
    setBusy(true);
    setUpdatesNotice('');
    try {
      const p = await readResponse(request, 'NotificationPreferences', path, {
        method: 'PUT',
        body: JSON.stringify({
          emailEnabled: saved.emailEnabled,
          emailScope: saved.emailScope,
          allUpdates,
        }),
      });
      if (!live.current) return;
      setSaved(p);
      setAllUpdates(p.allUpdates === true);
      setUpdatesNotice(
        p.allUpdates
          ? 'You will be told about every handover update.'
          : 'You will be told about your visits only.',
      );
    } catch (err) {
      if (live.current)
        onError(err instanceof Error ? human(err.message) : 'Unable to save notification settings');
    } finally {
      if (live.current) setBusy(false);
    }
  }
  const changed = !!saved && (saved.emailEnabled !== enabled || saved.emailScope !== scope),
    updatesChanged = !!saved && (saved.allUpdates === true) !== allUpdates;
  return (
    <>
      {careRecipient && (
        <article className="card">
          <h2>Updates about your care</h2>
          <p className="muted">
            You are always reminded before a visit you attend, and told when one is cancelled or its
            time changes. Turn this on to also hear about everything else on your handovers: who was
            assigned, notes, and when something is completed.
          </p>
          {!saved ? (
            <p>Loading…</p>
          ) : (
            <form className="group-form" onSubmit={(e) => void saveUpdates(e)}>
              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={allUpdates}
                  onChange={(e) => setAllUpdates(e.target.checked)}
                />
                Tell me about all updates
              </label>
              <button className="primary" disabled={disabled || busy || !updatesChanged}>
                Save my choice
              </button>
              {updatesNotice && <p role="status">{updatesNotice}</p>}
            </form>
          )}
        </article>
      )}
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
                {copy.emailUnreachable}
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
    </>
  );
}
