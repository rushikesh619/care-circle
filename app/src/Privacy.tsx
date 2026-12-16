import React, { useEffect, useRef, useState } from 'react';
import { safeHandler } from './safe-handler';
import { human, readResponse, type ApiRequest } from './api-response';
import type { Group, PrivacyRequest } from './api-types';
import { useLatestCallback } from './use-latest-callback';
import { ListControls } from './ListControls';
import { emptyFilters, withListQuery, type ListFilters } from './list-query.mts';

const labels = {
  ACCESS: 'Access my data',
  EXPORT: 'Export my data',
  RECTIFY: 'Correct my data',
  DELETE: 'Request deletion',
  WITHDRAW: 'Request consent withdrawal',
};
export function Privacy({
  request,
  groups,
  disabled,
  onError,
}: {
  request: ApiRequest;
  groups: Group[];
  disabled: boolean;
  onError: (message: string) => void;
}) {
  const [type, setType] = useState<PrivacyRequest['type']>('ACCESS'),
    [group, setGroup] = useState(''),
    [items, setItems] = useState<PrivacyRequest[]>([]),
    [cursor, setCursor] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [command, setCommand] = useState<{ key: string; body: string } | null>(null),
    [filters, setFilters] = useState<ListFilters>(emptyFilters);
  const sequence = useRef(0);
  async function load(more = false) {
    const seq = ++sequence.current;
    const page = await readResponse(
      request,
      'PrivacyRequestPage',
      withListQuery('/privacy-requests?limit=20', filters) +
        (more && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''),
    );
    if (sequence.current !== seq) return;
    setItems((old) => (more ? [...old, ...page.items] : page.items));
    setCursor(page.nextCursor);
  }
  const loadLatest = useLatestCallback(async () => {
    try {
      await load();
    } catch (e) {
      onError(e instanceof Error ? human(e.message) : 'Unable to load privacy requests');
    }
  });
  useEffect(() => {
    const activeSequence = sequence;
    void loadLatest();
    return () => {
      activeSequence.current++;
    };
  }, [filters, loadLatest]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (disabled || busy) return;
    const cmd = command ?? {
      key: crypto.randomUUID(),
      body: JSON.stringify({ type, ...(group ? { groupId: group } : {}) }),
    };
    setCommand(cmd);
    setBusy(true);
    setNotice('');
    try {
      const row = await readResponse(request, 'PrivacyRequest', '/privacy-requests', {
        method: 'POST',
        headers: { 'Idempotency-Key': cmd.key },
        body: cmd.body,
      });
      setCommand(null);
      setItems((old) => [row, ...old.filter((r) => r.id !== row.id)]);
      setNotice('Request recorded for review. No records have been erased or exported.');
    } catch (e) {
      // Preserve the exact command and key after an uncertain network response.
      if (
        e &&
        typeof e === 'object' &&
        'status' in e &&
        [400, 401, 403, 409, 422].includes(Number(e.status))
      )
        setCommand(null);
      throw e;
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="card">
      <h2>Privacy requests</h2>
      <p className="muted">
        Synthetic test requests only. Requests need authorized review; submitting one does not
        export, erase or withdraw access automatically.
      </p>
      <form className="group-form" onSubmit={safeHandler(onError, submit)}>
        <label>
          Request type
          <select
            disabled={disabled || busy || !!command}
            value={type}
            onChange={(e) => setType(e.target.value as PrivacyRequest['type'])}
          >
            {Object.entries(labels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Care circle (optional)
          <select
            disabled={disabled || busy || !!command}
            value={group}
            onChange={(e) => setGroup(e.target.value)}
          >
            <option value="">My account</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        <button className="primary" disabled={disabled || busy}>
          {command ? 'Retry same privacy request' : 'Submit request for review'}
        </button>
      </form>
      {notice && <p role="status">{notice}</p>}
      <h3>My requests</h3>
      <ListControls
        label="Filter and sort my privacy requests"
        value={filters}
        onChange={setFilters}
        fields={[
          {
            kind: 'select',
            key: 'type',
            label: 'Show type',
            options: Object.entries(labels).map(([value, label]) => ({ value, label })),
          },
          {
            kind: 'select',
            key: 'status',
            label: 'Show status',
            options: ['PENDING', 'IN_REVIEW', 'RESOLVED', 'REJECTED'],
          },
        ]}
      />
      {items.length ? (
        <ul>
          {items.map((r) => (
            <li key={r.id}>
              {labels[r.type]} · {human(r.status)} · {new Date(r.requestedAt).toLocaleString()}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No requests match this filter.</p>
      )}
      <div className="actions">
        <button disabled={disabled || busy} onClick={safeHandler(onError, () => load())}>
          Refresh requests
        </button>
        {cursor && (
          <button disabled={disabled || busy} onClick={safeHandler(onError, () => load(true))}>
            Load more requests
          </button>
        )}
      </div>
    </article>
  );
}
