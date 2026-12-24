// A local date and time ("YYYY-MM-DDTHH:mm", the datetime-local format) edited as a date, an
// hour 1–12, minutes and AM/PM, so every browser shows the same 12-hour clock.

export type Period = 'AM' | 'PM';
export type Parts = { date: string; hour: number; minute: number; period: Period };

const pattern = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/;

/** The parts of a local date-time; a blank or malformed value starts at 9:00 AM with no date. */
export function splitLocal(value: string): Parts {
  const m = pattern.exec(value);
  if (!m) return { date: '', hour: 9, minute: 0, period: 'AM' };
  const h24 = Number(m[2]);
  return {
    date: m[1],
    hour: h24 % 12 === 0 ? 12 : h24 % 12,
    minute: Number(m[3]),
    period: h24 < 12 ? 'AM' : 'PM',
  };
}

/** The local date-time for the parts, or '' while no date is chosen. 12 AM is midnight. */
export function joinLocal(p: Parts): string {
  if (!p.date) return '';
  const h24 = (p.hour % 12) + (p.period === 'PM' ? 12 : 0);
  return p.date + 'T' + String(h24).padStart(2, '0') + ':' + String(p.minute).padStart(2, '0');
}

/**
 * A clock time typed as "8:00 AM", "8 am", "8:30pm" or 24-hour "20:30", as 24-hour "HH:mm";
 * null when it is not a real time. 12 AM is midnight, 12 PM is noon.
 */
export function parseClock(text: string): string | null {
  const t = text.trim().toLowerCase().replace(/\./g, '');
  const pad = (h: number, m: number) =>
    String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
  const twelve = /^(\d{1,2})(?::([0-5]\d))?\s*(am|pm|a|p)$/.exec(t);
  if (twelve) {
    const h = Number(twelve[1]),
      m = Number(twelve[2] ?? 0);
    if (h < 1 || h > 12) return null;
    return pad((h % 12) + (twelve[3].startsWith('p') ? 12 : 0), m);
  }
  const day = /^(\d{1,2}):([0-5]\d)$/.exec(t);
  if (day && Number(day[1]) <= 23) return pad(Number(day[1]), Number(day[2]));
  return null;
}

/** A 24-hour "HH:mm" time as "8:00 AM"; anything else is returned unchanged. */
export function formatClock(hhmm: string): string {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!m) return hhmm;
  const h = Number(m[1]);
  return (h % 12 === 0 ? 12 : h % 12) + ':' + m[2] + ' ' + (h < 12 ? 'AM' : 'PM');
}

/** Minute choices in 5-minute steps, plus the given minute when it falls between them. */
export function minuteChoices(current: number): number[] {
  const steps = Array.from({ length: 12 }, (_, i) => i * 5);
  return steps.includes(current) ? steps : [...steps, current].sort((a, b) => a - b);
}
