import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GITHUB_REFRESH_MS,
  GITHUB_RETRY_MS,
  type GitHubContributionSnapshot,
} from '@lucidity/shared';
import {
  fetchGitHubContributions,
  getGitHubContributions,
  GitHubFetchError,
  type ContributionCache,
  type ContributionCacheRecord,
} from './githubContributions.js';

const now = Date.UTC(2026, 8, 15, 12);
const snapshot: GitHubContributionSnapshot = {
  login: 'ankitsejwal',
  fetchedAt: now,
  totalContributions: 2,
  weeks: [
    {
      contributionDays: [
        {
          date: '2026-09-15',
          contributionCount: 2,
          contributionLevel: 'FIRST_QUARTILE',
        },
      ],
    },
  ],
};
const payload = {
  data: {
    viewer: {
      databaseId: 42,
      login: snapshot.login,
      contributionsCollection: {
        contributionCalendar: { totalContributions: 2, weeks: snapshot.weeks },
      },
    },
  },
};

function cache(initial: Partial<ContributionCacheRecord> = {}) {
  let state: ContributionCacheRecord = {
    snapshot: null,
    refreshAfter: 0,
    refreshing: false,
    reconnect: false,
    ...initial,
  };
  const store: ContributionCache = {
    read: async () => ({ ...state }),
    claim: async (time, expectedRefreshAfter) => {
      if (
        state.refreshAfter > time &&
        (state.refreshing || state.refreshAfter !== expectedRefreshAfter)
      ) return null;
      state = { ...state, refreshing: true, refreshAfter: time + 60_000 };
      return 'lease';
    },
    finish: async (_lease, next, refreshAfter, reconnect) => {
      state = {
        snapshot: next ?? state.snapshot,
        refreshAfter,
        refreshing: false,
        reconnect,
      };
    },
  };
  return store;
}

test('fetch uses the token owner, verifies identity and returns only graph data', async () => {
  const fetcher: typeof fetch = async (url, init) => {
    assert.equal(url, 'https://api.github.com/graphql');
    assert.equal(init?.method, 'POST');
    assert.equal(
      (init?.headers as Record<string, string>).Authorization,
      'Bearer test-token',
    );
    assert.match(String(init?.body), /viewer/);
    assert.doesNotMatch(String(init?.body), /ankitsejwal/);
    return Response.json(payload);
  };
  assert.deepEqual(
    await fetchGitHubContributions('test-token', '42', fetcher, () => now),
    snapshot,
  );
  await assert.rejects(
    fetchGitHubContributions('test-token', '43', fetcher, () => now),
    (e: GitHubFetchError) => e.reconnect,
  );
});

test('HTTP 200 with GraphQL errors and invalid day data are failures', async () => {
  for (const body of [
    { ...payload, errors: [{ message: 'rate limited' }] },
    { data: null },
    {
      data: {
        viewer: {
          ...payload.data.viewer,
          contributionsCollection: {
            contributionCalendar: { totalContributions: -1, weeks: [] },
          },
        },
      },
    },
  ])
    await assert.rejects(
      fetchGitHubContributions(
        'token',
        '42',
        async () => Response.json(body),
        () => now,
      ),
    );
});

test('revoked tokens request reconnection; GitHub rate limits supply the next retry', async () => {
  await assert.rejects(
    fetchGitHubContributions(
      'token',
      '42',
      async () => new Response('', { status: 401 }),
      () => now,
    ),
    (e: GitHubFetchError) => e.reconnect,
  );
  const reset = now + 3_600_000;
  await assert.rejects(
    fetchGitHubContributions(
      'token',
      '42',
      async () =>
        Response.json(
          { errors: [{}] },
          {
            headers: {
              'x-ratelimit-remaining': '0',
              'x-ratelimit-reset': String(reset / 1000),
            },
          },
        ),
      () => now,
    ),
    (e: GitHubFetchError) => e.retryAt === reset,
  );
});

test('successful refresh is reused across opens for twelve hours, including the boundary', async () => {
  const store = cache();
  let calls = 0;
  let time = now;
  const load = async () => {
    calls++;
    return { ...snapshot, fetchedAt: time };
  };
  const first = await getGitHubContributions(store, load, () => time);
  assert.equal(first.status, 'ready');
  assert.equal(first.retryAt, now + GITHUB_REFRESH_MS);
  time += GITHUB_REFRESH_MS - 1;
  await getGitHubContributions(store, load, () => time);
  assert.equal(calls, 1);
  time++;
  await getGitHubContributions(store, load, () => time);
  assert.equal(calls, 2);
});

test('simultaneous opens return stale data while one request owns the refresh', async () => {
  const old = { ...snapshot, fetchedAt: now - GITHUB_REFRESH_MS };
  const store = cache({ snapshot: old });
  let resolve!: (value: GitHubContributionSnapshot) => void;
  let started!: () => void;
  const starting = new Promise<void>((r) => {
    started = r;
  });
  const first = getGitHubContributions(
    store,
    () => {
      started();
      return new Promise((r) => {
        resolve = r;
      });
    },
    () => now,
  );
  await starting;
  const second = await getGitHubContributions(
    store,
    () => {
      throw new Error('duplicate request');
    },
    () => now,
  );
  assert.equal(second.status, 'refreshing');
  assert.deepEqual(second.snapshot, old);
  resolve(snapshot);
  assert.deepEqual((await first).snapshot, snapshot);
});

test('manual refresh bypasses the twelve-hour cache but coalesces repeated pulls for a minute', async () => {
  const store = cache({ snapshot, refreshAfter: now + GITHUB_REFRESH_MS });
  let calls = 0;
  let time = now + 59_999;
  const load = async () => {
    calls++;
    return { ...snapshot, fetchedAt: time, totalContributions: 7 };
  };
  await getGitHubContributions(store, load, () => time, true);
  assert.equal(calls, 0);
  time++;
  const results = await Promise.all(
    Array.from({ length: 5 }, () =>
      getGitHubContributions(store, load, () => time, true)),
  );
  assert.equal(calls, 1);
  assert.ok(results.some((result) => result.snapshot?.totalContributions === 7));
  await getGitHubContributions(store, load, () => time, true);
  assert.equal(calls, 1);
});

test('manual refresh preserves failed snapshots and cannot bypass rate-limit or reconnect cooldowns', async () => {
  for (const reconnect of [false, true]) {
    const store = cache({ snapshot, refreshAfter: now + GITHUB_REFRESH_MS });
    const time = now + 60_000;
    const retryAt = time + GITHUB_RETRY_MS * 2;
    const result = await getGitHubContributions(
      store,
      async () => { throw new GitHubFetchError(reconnect, retryAt); },
      () => time,
      true,
    );
    assert.deepEqual(result.snapshot, snapshot);
    assert.equal(result.retryAt, retryAt);
    await getGitHubContributions(
      store,
      async () => assert.fail('cooldown bypassed'),
      () => time + 60_000,
      true,
    );
  }
});

test('a failed refresh preserves the last good snapshot and applies a retry cooldown', async () => {
  const old = { ...snapshot, fetchedAt: now - GITHUB_REFRESH_MS };
  const store = cache({ snapshot: old });
  const result = await getGitHubContributions(
    store,
    async () => {
      throw new Error('offline');
    },
    () => now,
  );
  assert.equal(result.status, 'unavailable');
  assert.deepEqual(result.snapshot, old);
  assert.equal(result.retryAt, now + GITHUB_RETRY_MS);
  await getGitHubContributions(
    store,
    async () => assert.fail('must not retry yet'),
    () => now + 1,
  );
});

test('first-load failure is explicit and reconnection keeps old contributions', async () => {
  assert.equal(
    (
      await getGitHubContributions(
        cache(),
        async () => {
          throw new Error();
        },
        () => now,
      )
    ).snapshot,
    null,
  );
  const old = { ...snapshot, fetchedAt: now - GITHUB_REFRESH_MS };
  const result = await getGitHubContributions(
    cache({ snapshot: old }),
    async () => {
      throw new GitHubFetchError(true);
    },
    () => now,
  );
  assert.equal(result.status, 'reconnect');
  assert.deepEqual(result.snapshot, old);
});
