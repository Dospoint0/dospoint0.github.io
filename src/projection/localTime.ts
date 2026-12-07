export interface ClockTime { hours: number; minutes: number; seconds: number }

export function localClockTime(now: Date): ClockTime {
  return { hours: now.getHours(), minutes: now.getMinutes(), seconds: now.getSeconds() };
}

const pad = (n: number) => String(n).padStart(2, '0');

export function clockTimeKey({ hours, minutes, seconds }: ClockTime) {
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

export function parseClockTime(value: string): ClockTime | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(value);
  return match ? { hours: +match[1], minutes: +match[2], seconds: +(match[3] ?? 0) } : null;
}

export function localDateKey(date: Date) {
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Parse the date input as a local civil date, not UTC midnight. Use noon across DST changes. */
export function parseLocalDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match || +match[1] < 1) return null;
  const date = new Date(0);
  date.setHours(12, 0, 0, 0);
  date.setFullYear(+match[1], +match[2] - 1, +match[3]);
  return localDateKey(date) === value ? date : null;
}

const weekdayFormat = new Intl.DateTimeFormat('en', { weekday: 'long' });
const monthFormat = new Intl.DateTimeFormat('en', { month: 'long' });

export function formatCalendarDate(date: Date) {
  return {
    day: String(date.getDate()),
    weekday: weekdayFormat.format(date).toUpperCase(),
    month: monthFormat.format(date).toUpperCase(),
  };
}

export function nextLocalMidnight(now: Date) {
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  return midnight.getTime();
}
