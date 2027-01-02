import { useState } from 'react';
import { joinLocal, minuteChoices, splitLocal, type Parts } from './time-12h.mts';

/**
 * A date and a 12-hour time (hour, minutes, AM/PM) for a "YYYY-MM-DDTHH:mm" local value. The
 * browser's own datetime picker follows the device locale and often shows a 24-hour clock.
 */
export function DateTime12({
  label,
  value,
  onChange,
  required,
  disabled,
  min,
  max = '9999-12-31',
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  required?: boolean;
  disabled?: boolean;
  /** The first and last day the picker offers ("YYYY-MM-DD"); see date-limits.mts. */
  min?: string;
  max?: string;
}) {
  // The parts live here so a time chosen before the date is kept; a new value from outside
  // (a different record) replaces them.
  const [parts, setParts] = useState(() => splitLocal(value)),
    [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (value !== joinLocal(parts)) setParts(splitLocal(value));
  }
  const set = (patch: Partial<Parts>) => {
    const next = { ...parts, ...patch },
      joined = joinLocal(next);
    setParts(next);
    setSeen(joined);
    onChange(joined);
  };
  return (
    <fieldset className="datetime-12" disabled={disabled}>
      <legend>{label}</legend>
      <label>
        Date
        <input
          type="date"
          min={min}
          max={max}
          required={required}
          value={parts.date}
          onChange={(e) => set({ date: e.target.value })}
        />
      </label>
      <label>
        Hour
        <select value={parts.hour} onChange={(e) => set({ hour: Number(e.target.value) })}>
          {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
            <option key={h} value={h}>
              {h}
            </option>
          ))}
        </select>
      </label>
      <label>
        Minutes
        <select value={parts.minute} onChange={(e) => set({ minute: Number(e.target.value) })}>
          {minuteChoices(parts.minute).map((m) => (
            <option key={m} value={m}>
              {String(m).padStart(2, '0')}
            </option>
          ))}
        </select>
      </label>
      <label>
        AM / PM
        <select
          value={parts.period}
          onChange={(e) => set({ period: e.target.value === 'PM' ? 'PM' : 'AM' })}
        >
          <option value="AM">AM</option>
          <option value="PM">PM</option>
        </select>
      </label>
    </fieldset>
  );
}
