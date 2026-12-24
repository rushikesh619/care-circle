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

/** Minute choices in 5-minute steps, plus the given minute when it falls between them. */
export function minuteChoices(current: number): number[] {
  const steps = Array.from({ length: 12 }, (_, i) => i * 5);
  return steps.includes(current) ? steps : [...steps, current].sort((a, b) => a - b);
}
