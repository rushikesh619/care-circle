// Shared list sort/filter state for every listing, turned into the list endpoint's query string.
export type DateSort = 'newest' | 'oldest';
export const dateSortLabels: Record<DateSort, string> = {
  newest: 'Newest first',
  oldest: 'Oldest first',
};
export const parseDateSort = (v: string): DateSort => (v === 'oldest' ? 'oldest' : 'newest');

export type ListFilters = { sort: DateSort; values: Record<string, string> };
export const emptyFilters = (): ListFilters => ({ sort: 'newest', values: {} });

/**
 * Appends sort and non-empty filters to `path`, keeping any query already on it. Keys are
 * emitted in sorted order so the same filters always give the same URL (and cursor binding).
 */
export function withListQuery(path: string, f: ListFilters): string {
  const [base, existing = ''] = path.split('?');
  const q = new URLSearchParams(existing);
  for (const key of Object.keys(f.values).sort()) {
    const value = f.values[key].trim();
    if (value) q.set(key, value);
  }
  if (f.sort !== 'newest') q.set('sort', f.sort);
  const text = q.toString();
  return text ? base + '?' + text : base;
}

/** True when `f` differs from the list's defaults (sort or any filter value). */
export function filtersSet(f: ListFilters, defaults: ListFilters = emptyFilters()): boolean {
  if (f.sort !== defaults.sort) return true;
  const keys = new Set([...Object.keys(f.values), ...Object.keys(defaults.values)]);
  return [...keys].some((k) => (f.values[k] ?? '').trim() !== (defaults.values[k] ?? '').trim());
}

/** Readable option label for an API enum value, e.g. PENDING_APPROVAL -> Pending approval. */
export const enumLabel = (v: string) =>
  v ? v.charAt(0) + v.slice(1).toLowerCase().replaceAll('_', ' ') : v;

/** Client-side sort and filter for small bounded lists that the API returns whole. */
export function filterLocal<T>(
  rows: readonly T[],
  opts: {
    text?: string;
    fields: (row: T) => string[];
    match?: (row: T) => boolean;
    sortKey: (row: T) => string;
    descending?: boolean;
  },
): T[] {
  const needle = (opts.text ?? '').trim().toLowerCase();
  const kept = rows.filter(
    (r) =>
      (opts.match ? opts.match(r) : true) &&
      (!needle || opts.fields(r).some((v) => v.toLowerCase().includes(needle))),
  );
  const sorted = [...kept].sort((a, b) =>
    opts.sortKey(a).localeCompare(opts.sortKey(b), undefined, { sensitivity: 'base' }),
  );
  return opts.descending ? sorted.reverse() : sorted;
}

/** Minutes east of UTC that `zone` observes at instant `at`. */
function zoneOffsetMinutes(zone: string, at: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(at));
  const n = (type: string) => Number(parts.find((x) => x.type === type)?.value);
  const local = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
  return Math.round((local - Math.floor(at / 1000) * 1000) / 60000);
}

/** ISO instant of local midnight starting `day` (YYYY-MM-DD) in `zone`; null if invalid. */
export function zoneDayStart(day: string, zone: string, plusDays = 0): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const wall = Date.parse(day + 'T00:00:00Z');
  if (!Number.isFinite(wall)) return null;
  const target = wall + plusDays * 86400000;
  // Two passes settle the offset across DST changes.
  let at = target - zoneOffsetMinutes(zone, target) * 60000;
  at = target - zoneOffsetMinutes(zone, at) * 60000;
  return new Date(at).toISOString();
}

/**
 * Turns `fromDay`/`toDay` date-picker values into the API's `from` (inclusive) and `to`
 * (exclusive, the midnight after `toDay`) instants for the care circle's time zone.
 */
export function withDayRange(f: ListFilters, zone: string): ListFilters {
  const { fromDay = '', toDay = '', ...rest } = f.values;
  const from = fromDay ? zoneDayStart(fromDay, zone) : null,
    to = toDay ? zoneDayStart(toDay, zone, 1) : null;
  return {
    sort: f.sort,
    values: { ...rest, ...(from ? { from } : {}), ...(to ? { to } : {}) },
  };
}
