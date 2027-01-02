// Which dates each date field accepts. A field follows one of three rules:
//
// - 'todayOrPast': something that has already happened or exists (a document's date, when a
//   dose was actually taken, the days of a history filter). Never a day or time still to come.
// - 'todayOrFuture': something being planned (a handover's time, the day a medicine ends).
//   Never a day or time that has passed.
// - 'any': past and future both make sense (the day a medicine was started, the day of doses
//   being looked at).
//
// Every rule also keeps the year sensible, so a slip such as 0026 or 20226 is caught. A date of
// birth has its own, narrower rule (sos-rules.mts). Values are the browser's own text forms:
// "YYYY-MM-DD" for a day and "YYYY-MM-DDTHH:mm" for a day and time, which sort as text.

export type DateRule = 'todayOrPast' | 'todayOrFuture' | 'any';

const pad = (n: number) => String(n).padStart(2, '0');
/** A moment as the device's own "YYYY-MM-DDTHH:mm". */
export function localMinute(at: Date): string {
  const day = at.getFullYear() + '-' + pad(at.getMonth() + 1) + '-' + pad(at.getDate());
  return day + 'T' + pad(at.getHours()) + ':' + pad(at.getMinutes());
}
/** A moment as the device's own "YYYY-MM-DD". */
export const localDay = (at: Date): string => localMinute(at).slice(0, 10);

export const EARLIEST_DAY = '1900-01-01';
const YEARS_AHEAD = 10;
/** The last day a planned date may fall on: the end of the tenth year from now. */
export const latestDay = (today: string): string =>
  String(Number(today.slice(0, 4)) + YEARS_AHEAD) + '-12-31';

/** The first and last day a date picker offers under a rule. */
export function dayBounds(rule: DateRule, today: string): { min: string; max: string } {
  return {
    min: rule === 'todayOrFuture' ? today : EARLIEST_DAY,
    max: rule === 'todayOrPast' ? today : latestDay(today),
  };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const problems = {
  year: 'Check the year: that date is too far away.',
  pastDay: 'Choose today or a later date.',
  pastTime: 'That time has already passed today. Choose a later time.',
  futureDay: 'Choose today or an earlier date.',
  futureTime: 'That time has not come yet. Choose a time that has passed.',
};

/**
 * Why a chosen day breaks its rule, or '' when it does not. `kept` is the value the record
 * already had: a value that was not changed is never refused, so a record whose date has since
 * passed can still have its other details corrected. An empty or unfinished value is not this
 * function's business; the form says "choose a date" where one is required.
 */
export function dayProblem(rule: DateRule, day: string, today: string, kept = ''): string {
  if (!DAY.test(day) || day === kept) return '';
  const { min, max } = dayBounds(rule, today);
  if (rule === 'todayOrFuture' && day < today) return problems.pastDay;
  if (rule === 'todayOrPast' && day > today) return problems.futureDay;
  return day < min || day > max ? problems.year : '';
}

/** The same for a day and time, compared with the device's clock to the minute. */
export function whenProblem(rule: DateRule, value: string, now: Date, kept = ''): string {
  const day = value.slice(0, 10);
  if (value === kept || !DAY.test(day)) return '';
  const today = localDay(now),
    dayWrong = dayProblem(rule, day, today);
  if (dayWrong) return dayWrong;
  // Only today can still be wrong by the hour. A value without a time is checked as a day.
  if (value.length < 16 || day !== today) return '';
  const minute = localMinute(now);
  if (rule === 'todayOrFuture' && value < minute) return problems.pastTime;
  if (rule === 'todayOrPast' && value > minute) return problems.futureTime;
  return '';
}

/**
 * The days a "from" and a "to" filter offer together: each stays inside the rule's bounds and
 * on its own side of the other, so a range cannot be chosen backwards.
 */
export function rangeBounds(rule: DateRule, today: string, from: string, to: string) {
  const { min, max } = dayBounds(rule, today);
  const inside = (day: string) => DAY.test(day) && day >= min && day <= max;
  return {
    from: { min, max: inside(to) ? to : max },
    to: { min: inside(from) ? from : min, max },
  };
}
