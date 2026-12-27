// Shared sort/filter toolbar for list views. State lives in the caller (ListFilters), so each
// list turns it into its own request or client-side filter.
import { useEffect, useState } from 'react';
import {
  dateSortLabels,
  emptyFilters,
  enumLabel,
  filtersSet,
  parseDateSort,
  type DateSort,
  type ListFilters,
} from './list-query.mts';

export type FilterField =
  | {
      kind: 'select';
      key: string;
      label: string;
      options: readonly (string | { value: string; label: string })[];
      allLabel?: string;
    }
  | { kind: 'search'; key: string; label: string; placeholder?: string }
  | {
      kind: 'date';
      key: string;
      label: string;
      /** The first and last day the calendar offers. */
      bounds?: { min: string; max: string };
    };

/** Search text is applied after a short pause so typing does not send a request per key. */
export function SearchField({
  label,
  placeholder,
  value,
  onCommit,
}: {
  label: string;
  placeholder?: string;
  value: string;
  onCommit: (v: string) => void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (text === value) return;
    const timer = setTimeout(() => onCommit(text), 350);
    return () => clearTimeout(timer);
  }, [text, value, onCommit]);
  return (
    <label>
      {label}
      <input
        type="search"
        value={text}
        maxLength={100}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onCommit(text);
        }}
      />
    </label>
  );
}

export function ListControls({
  label,
  value,
  onChange,
  fields = [],
  sortLabels = dateSortLabels,
  defaults = emptyFilters(),
  sort = true,
  id,
  collapsed,
}: {
  label: string;
  value: ListFilters;
  onChange: (next: ListFilters) => void;
  fields?: readonly FilterField[];
  /** Sort options in display order; keys must be DateSort values. */
  sortLabels?: Partial<Record<DateSort, string>>;
  /** What "Clear filters" restores; also decides when the button shows. */
  defaults?: ListFilters;
  /** False for a list with one fixed order: no "Sort by" choice is offered. */
  sort?: boolean;
  /** For the "Filters" button that shows and hides this toolbar on a phone (`aria-controls`). */
  id?: string;
  /**
   * Given by a page that puts the toolbar behind a "Filters" button on phones: true while it
   * is folded away there. On wide screens the toolbar is always shown.
   */
  collapsed?: boolean;
}) {
  const set = (key: string, v: string) =>
    onChange({ ...value, values: { ...value.values, [key]: v } });
  return (
    <div
      id={id}
      className={
        'list-toolbar' +
        (collapsed === undefined ? '' : ' collapsible' + (collapsed ? '' : ' filters-open'))
      }
      role="group"
      aria-label={label}
    >
      {sort && (
        <label>
          Sort by
          <select
            value={value.sort}
            onChange={(e) => onChange({ ...value, sort: parseDateSort(e.target.value) })}
          >
            {Object.entries(sortLabels).map(([v, text]) => (
              <option key={v} value={v}>
                {text}
              </option>
            ))}
          </select>
        </label>
      )}
      {fields.map((f) =>
        f.kind === 'select' ? (
          <label key={f.key}>
            {f.label}
            <select value={value.values[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)}>
              <option value="">{f.allLabel ?? 'All'}</option>
              {f.options.map((o) => {
                const opt = typeof o === 'string' ? { value: o, label: enumLabel(o) } : o;
                return (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                );
              })}
            </select>
          </label>
        ) : f.kind === 'search' ? (
          <SearchField
            key={f.key}
            label={f.label}
            placeholder={f.placeholder}
            value={value.values[f.key] ?? ''}
            onCommit={(v) => set(f.key, v)}
          />
        ) : (
          <label key={f.key}>
            {f.label}
            <input
              type="date"
              min={f.bounds?.min}
              max={f.bounds?.max ?? '9999-12-31'}
              value={value.values[f.key] ?? ''}
              onChange={(e) => set(f.key, e.target.value)}
            />
          </label>
        ),
      )}
      {filtersSet(value, defaults) && (
        <button type="button" onClick={() => onChange(defaults)}>
          Clear filters
        </button>
      )}
    </div>
  );
}
