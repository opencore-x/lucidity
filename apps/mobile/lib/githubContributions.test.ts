import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GitHubContributionsResponseSchema,
  GITHUB_REFRESH_MS,
  type GitHubContributionsResponse,
} from '@lucidity/shared';
import {
  githubCalendarWindow,
  githubDayLabel,
  githubRefreshDue,
  githubUpdatedLabel,
} from './githubContributions';

const fetchedAt = Date.UTC(2026, 8, 15, 12);
const data: GitHubContributionsResponse = {
  status: 'ready',
  retryAt: fetchedAt + GITHUB_REFRESH_MS,
  snapshot: {
    fetchedAt,
    login: 'ankitsejwal',
    totalContributions: 1,
    weeks: [
      {
        contributionDays: [
          { date: '2026-09-15', contributionCount: 1, contributionLevel: 'FIRST_QUARTILE' },
        ],
      },
    ],
  },
};

test('persisted freshness survives app restarts; failure cooldown uses retryAt', () => {
  const restored = GitHubContributionsResponseSchema.parse(JSON.parse(JSON.stringify(data)));
  assert.equal(githubRefreshDue(restored, restored.retryAt - 1), false);
  assert.equal(githubRefreshDue(restored, restored.retryAt), true);
  assert.equal(
    githubRefreshDue(
      { ...restored, status: 'unavailable', retryAt: fetchedAt + 60_000 },
      fetchedAt
    ),
    false
  );
  assert.equal(githubRefreshDue(undefined, fetchedAt), true);
});

test('year navigation covers every week without overlapping or skipping weeks', () => {
  const weeks = Array.from({ length: 53 }, (_, i) => i);
  let offset = 0;
  const seen: number[] = [];
  do {
    const page = githubCalendarWindow(weeks, offset++);
    seen.unshift(...page.weeks);
    if (!page.canGoBack) break;
  } while (offset < 10);
  assert.deepEqual(seen, weeks);
  assert.equal(githubCalendarWindow(weeks, 0).canGoForward, false);
  assert.deepEqual(githubCalendarWindow(weeks, 100).weeks, [0]);
});

test('calendar labels preserve the GitHub date in timezones west of UTC', () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = 'America/Los_Angeles';
    assert.equal(
      githubDayLabel(data.snapshot!.weeks[0].contributionDays[0]),
      '1 contribution on Sep 15'
    );
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test('saved timestamps remain honest across days and clock changes', () => {
  assert.equal(githubUpdatedLabel(fetchedAt, fetchedAt), 'Updated just now');
  assert.equal(githubUpdatedLabel(fetchedAt, fetchedAt - 1000), 'Updated just now');
  assert.equal(githubUpdatedLabel(fetchedAt, fetchedAt + 21_600_000), 'Updated 6h ago');
  assert.equal(githubUpdatedLabel(fetchedAt, fetchedAt + 172_800_000), 'Updated 2d ago');
});

test('corrupt cache or malformed upstream days do not become a graph', () => {
  assert.equal(
    GitHubContributionsResponseSchema.safeParse({
      ...data,
      snapshot: { ...data.snapshot, weeks: [] },
    }).success,
    false
  );
  assert.equal(
    GitHubContributionsResponseSchema.safeParse({
      ...data,
      snapshot: { ...data.snapshot, login: '../../somewhere' },
    }).success,
    false
  );
});
