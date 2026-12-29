import type { GitHubContributionDay } from '@lucidity/shared';

const DAY_MS = 86_400_000;
const dayKey = (day: number) => new Date(day).toISOString().slice(0, 10);
const month = new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' });
const date = new Intl.DateTimeFormat('en-GB', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function contributionQuarters(days: GitHubContributionDay[]) {
  const periods = new Map<number, GitHubContributionDay[]>();
  for (const day of days) {
    const dayDate = new Date(day.date);
    const start = Date.UTC(dayDate.getUTCFullYear(), Math.floor(dayDate.getUTCMonth() / 3) * 3, 1);
    const period = periods.get(start);
    if (period) period.push(day);
    else periods.set(start, [day]);
  }
  return [...periods].sort(([a], [b]) => a - b).map(([start, values]) => {
    const first = new Date(start);
    const year = first.getUTCFullYear(), firstMonth = first.getUTCMonth();
    const end = Date.UTC(year, firstMonth + 3, 1);
    const startSunday = start - first.getUTCDay() * DAY_MS;
    const weeks = Math.ceil((end - startSunday) / (7 * DAY_MS));
    const byDate = new Map(values.map(day => [day.date, day]));
    return {
      start,
      label: `${month.format(start)} – ${month.format(end - DAY_MS)} ${year}`,
      rows: Array.from({ length: 7 }, (_, weekday) => Array.from({ length: weeks }, (_, week) =>
        byDate.get(dayKey(startSunday + (week * 7 + weekday) * DAY_MS)))),
      days: values.sort((a, b) => a.date.localeCompare(b.date)),
    };
  });
}

export function contributionDayLabel(day: GitHubContributionDay) {
  return `${day.contributionCount.toLocaleString()} ${day.contributionCount === 1 ? 'contribution' : 'contributions'} on ${date.format(Date.parse(day.date))}`;
}

export function nearbyContributionDay(days: GitHubContributionDay[], selected: string, key: string) {
  if (key === 'Home') return days[0];
  if (key === 'End') return days.at(-1);
  const offsets: Record<string, number> = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 };
  const offset = offsets[key];
  if (offset === undefined) return;
  const target = dayKey(Date.parse(selected) + offset * DAY_MS);
  return days.find(day => day.date === target);
}

export function githubShortcut(kind: 'reviews' | 'pulls' | 'issues', login: string | null) {
  const who = login && /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(login) ? login : '@me';
  const [path, filter] = kind === 'reviews' ? ['/pulls', `is:pr review-requested:${who}`] :
    kind === 'pulls' ? ['/pulls', `is:pr author:${who}`] : ['/issues', `is:issue assignee:${who}`];
  const url = new URL(path, 'https://github.com');
  url.searchParams.set('q', `is:open ${filter}`);
  return url.href;
}

export function githubPin(input: string) {
  const text = input.trim().replace(/\/$/, '');
  const name = text.replace(/^https:\/\/github\.com\//i, '');
  if (!/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?(?:\/[a-z\d._-]{1,100})?$/i.test(name) ||
      name.split('/').some(segment => segment === '.' || segment === '..')) return;
  return name;
}
