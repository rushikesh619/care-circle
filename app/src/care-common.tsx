// What the care screens (handovers, medications, timeline, notifications) share: the props they
// are given, how a write is sent, and paged lists.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Group, Member, Task } from './api-types';
import { human, type ApiRequest, type Page, type RequestBody } from './api-response';
import type { QueuedDose } from './dose-queue-rules.mts';
import { safeHandler } from './safe-handler';
import { useLatestCallback } from './use-latest-callback';

export type CareCommand = {
  path: string;
  method: string;
  body?: RequestBody;
  version?: number;
  key: string;
  group: string;
};
export type CareProps = {
  group: Group;
  members: Member[];
  me: string;
  stamp: string;
  disabled: boolean;
  request: ApiRequest;
  submit: (c: CareCommand) => Promise<boolean>;
  onError: (s: string) => void;
  fmt: (v: unknown) => string;
  setTransferBusy?: (b: boolean) => void;
  /** Offline dose actions waiting to sync (Medications only). */
  queue?: QueuedDose[];
  /** Opens Sync to review queued actions. */
  onReview?: () => void;
};
export const title = human;
export const manager = (p: CareProps) => ['PRIMARY_ADMIN', 'FAMILY_MEMBER'].includes(p.group.role);
export const active = (t: Task) => !['COMPLETED', 'CANCELLED'].includes(t.executionStatus);
export const run = (
  p: CareProps,
  path: string,
  method: string,
  body?: RequestBody,
  version?: number,
) => p.submit({ path, method, body, version, key: crypto.randomUUID(), group: p.group.id });
/**
 * A paged list. A live list reloads whenever a new snapshot arrives (`p.stamp`); a list that is
 * not live loads once per path and then only when Refresh is pressed.
 *
 * With `keep`, a change of path (another filter or sort) leaves the previous items in place
 * until the new ones arrive, instead of emptying the list; `settled` is false in between.
 *
 * An empty path asks for nothing: the list is empty and settled.
 */
export function usePage<T>(
  p: CareProps,
  path: string,
  parse: (raw: unknown) => Page<T>,
  live = true,
  keep = false,
) {
  const [items, setItems] = useState<T[]>([]),
    [cursor, setCursor] = useState<string | null>(null),
    [loading, setLoading] = useState(true),
    // The path the items on screen were loaded for ('' before the first answer).
    [shown, setShown] = useState(''),
    // The last load failed: the list is empty because it is unknown, not because nothing exists.
    [failed, setFailed] = useState(false);
  const seq = useRef(0),
    lastPath = useRef('');
  async function load(more = false) {
    const n = ++seq.current;
    if (!path) {
      setItems([]);
      setCursor(null);
      setShown('');
      setFailed(false);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const x = parse(
        await p.request(
          path +
            (path.includes('?') ? '&' : '?') +
            'limit=30' +
            (more && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''),
        ),
      );
      if (n !== seq.current) return;
      setItems((old) => (more ? [...old, ...x.items] : x.items));
      setCursor(x.nextCursor);
      setShown(path);
      setFailed(false);
    } catch (e) {
      if (n === seq.current) {
        setItems([]);
        setCursor(null);
        setShown(path);
        setFailed(true);
        p.onError(e instanceof Error ? title(e.message) : 'Unable to load records');
      }
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }
  const loadLatest = useLatestCallback(load),
    stamp = live ? p.stamp : '';
  useEffect(() => {
    const sequence = seq;
    if (lastPath.current !== path) {
      if (!keep) {
        setItems([]);
        setCursor(null);
      }
      lastPath.current = path;
    }
    void loadLatest();
    return () => {
      sequence.current++;
    };
  }, [path, stamp, keep, loadLatest]);
  return {
    items,
    cursor,
    loading,
    settled: shown === path,
    failed,
    load,
    onError: p.onError,
  };
}
/**
 * One record shown on its own above its list, because a notification, an address or another
 * page pointed at it (a handover, a medicine, a document). It is read by its id, so it is shown
 * whatever the list's filters are, and read again whenever the records change. When it can no
 * longer be read (deleted, or no longer this person's to see) `missing` is said and `gone` runs.
 */
export function useFocusedRecord<T extends { id: string }>(
  p: Pick<CareProps, 'stamp' | 'onError'>,
  id: string | undefined,
  read: (id: string) => Promise<T>,
  missing: string,
  gone: () => void,
): T | null {
  const [record, setRecord] = useState<T | null>(null);
  const goneLatest = useLatestCallback(gone),
    readLatest = useLatestCallback(read),
    fail = useLatestCallback(() => p.onError(missing));
  useEffect(() => {
    if (!id) {
      setRecord(null);
      return undefined;
    }
    let active = true;
    readLatest(id)
      .then((found) => {
        if (active) setRecord(found);
      })
      .catch(() => {
        if (!active) return;
        fail();
        goneLatest();
      });
    return () => {
      active = false;
    };
  }, [id, p.stamp, readLatest, fail, goneLatest]);
  return record && record.id === id ? record : null;
}
/**
 * Records whose last action was confirmed but whose refreshed copy has not arrived. Until it
 * does (or 20 seconds pass) that record's actions wait instead of sending a stale version; the
 * rest of the screen stays usable.
 */
export function useSettling() {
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
  return {
    isSettling: (record: { id: string; version: number }) => settling[record.id] === record.version,
    mark,
  };
}
export function PageMore({
  data,
  disabled,
}: {
  data: {
    cursor: string | null;
    loading: boolean;
    load: (more?: boolean) => Promise<void>;
    onError: (message: string) => void;
  };
  disabled: boolean;
}) {
  return (
    <div className="actions">
      {data.cursor && (
        <button
          type="button"
          disabled={disabled || data.loading}
          onClick={safeHandler(data.onError, () => data.load(true))}
        >
          Load more
        </button>
      )}
      <button
        type="button"
        disabled={disabled || data.loading}
        onClick={safeHandler(data.onError, () => data.load())}
      >
        {data.loading ? 'Loading…' : 'Refresh'}
      </button>
    </div>
  );
}
export function dateInput(v: unknown) {
  if (!(typeof v === 'string' || typeof v === 'number' || v instanceof Date) || !v) return '';
  const d = new Date(v);
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
export const instant = (v: string) => new Date(v).toISOString();
