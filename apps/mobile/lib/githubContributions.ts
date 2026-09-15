import { type GitHubContributionDay, type GitHubContributionsResponse } from '@lucidity/shared';

export function githubRefreshDue(
  data: GitHubContributionsResponse | undefined,
  now: number
): boolean {
  if (!data) return true;
  return now >= data.retryAt;
}

export function githubUpdatedLabel(fetchedAt: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - fetchedAt) / 60_000));
  if (minutes < 1) return 'Updated just now';
  if (minutes < 60) return `Updated ${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `Updated ${hours}h ago` : `Updated ${Math.floor(hours / 24)}d ago`;
}

/** Parse calendar dates as dates, never as UTC instants that can fall on yesterday locally. */
export function githubDayLabel(day: GitHubContributionDay): string {
  const [year, month, date] = day.date.split('-').map(Number);
  const label = new Date(year, month - 1, date, 12).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
  return `${day.contributionCount} ${day.contributionCount === 1 ? 'contribution' : 'contributions'} on ${label}`;
}

export function githubCalendarWindow<T>(weeks: readonly T[], offset: number, count = 13) {
  const page = Math.min(Math.max(0, offset), Math.max(0, Math.ceil(weeks.length / count) - 1));
  const end = weeks.length - page * count;
  return {
    weeks: weeks.slice(Math.max(0, end - count), end),
    canGoBack: end > count,
    canGoForward: page > 0,
  };
}
