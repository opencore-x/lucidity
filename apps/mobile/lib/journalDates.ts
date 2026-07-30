import { localDateOf } from './localDate';

/**
 * How a day is labelled in the timeline.
 *
 * "Today" and "Yesterday" rather than a date, because those are the two people actually
 * think in — and a heading that reads "Wednesday 29 July" for yesterday makes you do
 * arithmetic to work out it was yesterday. Anything inside the last week gets its weekday
 * ("Monday"); older than that gets a real date, because "Tuesday" stops being useful once
 * there's more than one of them behind you.
 */
export function dayLabel(localDate: string, today = localDateOf(new Date())): string {
  const delta = daysBetween(today, localDate);
  if (delta === 0) return 'Today';
  if (delta === 1) return 'Yesterday';

  const d = parseLocalDate(localDate);
  if (delta > 1 && delta < 7) {
    return d.toLocaleDateString(undefined, { weekday: 'long' });
  }
  const sameYear = d.getFullYear() === parseLocalDate(today).getFullYear();
  return d.toLocaleDateString(
    undefined,
    sameYear
      ? { weekday: 'short', day: 'numeric', month: 'long' }
      : { day: 'numeric', month: 'long', year: 'numeric' },
  );
}

/**
 * Parse `YYYY-MM-DD` as a LOCAL date.
 *
 * `new Date('2026-07-30')` is parsed as UTC midnight by spec, so anywhere west of
 * Greenwich it renders as the 29th — the same class of off-by-one-day bug the whole
 * feature is built to avoid, arriving through the back door of a label.
 */
export function parseLocalDate(localDate: string): Date {
  const [y, m, d] = localDate.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
}

/** Whole days from `to` back to `from`; positive when `from` is older. */
export function daysBetween(today: string, other: string): number {
  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  return Math.round((parseLocalDate(today).getTime() - parseLocalDate(other).getTime()) / MS_PER_DAY);
}

/** "3 captures · 2 min" — the one-line weight of a day. */
export function daySubtitle(segmentCount: number, totalDurationMs: number): string {
  const captures = `${segmentCount} capture${segmentCount === 1 ? '' : 's'}`;
  if (!totalDurationMs) return captures;
  const minutes = Math.round(totalDurationMs / 60000);
  return minutes < 1 ? `${captures} · under a minute` : `${captures} · ${minutes} min`;
}
