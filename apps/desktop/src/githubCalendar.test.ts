import assert from 'node:assert/strict';
import test from 'node:test';
import type { GitHubContributionDay } from '@lucidity/shared';
import { contributionQuarters, githubPin, githubShortcut, nearbyContributionDay } from '../renderer/githubCalendar.js';

const day = (date: string): GitHubContributionDay => ({ date, contributionLevel: 'NONE', contributionCount: 0 });

test('calendar quarters align to Sunday with seven rows and preserve adjacent dates', () => {
  const days = ['2026-01-01', '2026-01-02', '2026-01-09', '2025-12-31'].map(day);
  const [previous, current] = contributionQuarters(days);
  assert.equal(previous!.label, 'Oct – Dec 2025');
  assert.equal(current!.label, 'Jan – Mar 2026');
  assert.equal(current!.rows.length, 7);
  assert.equal(current!.rows[4]![0]?.date, '2026-01-01');
  assert.equal(current!.rows[5]![1]?.date, '2026-01-09');
  assert.equal(current!.rows[3]![0], undefined);
  assert.equal(nearbyContributionDay(current!.days, '2026-01-02', 'ArrowRight')?.date, '2026-01-09');
  assert.equal(nearbyContributionDay(current!.days, '2026-01-09', 'Home')?.date, '2026-01-01');
});

test('quick launch uses fixed GitHub search filters and pins accept only GitHub owners and repositories', () => {
  for (const [kind, path, query] of [
    ['reviews', '/pulls', 'is:open is:pr review-requested:fixture'],
    ['pulls', '/pulls', 'is:open is:pr author:fixture'],
    ['issues', '/issues', 'is:open is:issue assignee:fixture'],
  ] as const) {
    const url = new URL(githubShortcut(kind, 'fixture'));
    assert.equal(url.origin, 'https://github.com');
    assert.equal(url.pathname, path);
    assert.equal(url.searchParams.get('q'), query);
  }
  assert.equal(githubPin('https://github.com/Example/example.repo/'), 'Example/example.repo');
  assert.equal(githubPin('Example'), 'Example');
  assert.equal(githubPin('https://example.com/Example'), undefined);
  assert.equal(githubPin('Example/..'), undefined);
  assert.equal(githubPin('Example/name?tab=readme'), undefined);
});
