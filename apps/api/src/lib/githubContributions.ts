import {
  GITHUB_REFRESH_MS,
  GITHUB_RETRY_MS,
  GitHubContributionSnapshotSchema,
  type GitHubContributionSnapshot,
  type GitHubContributionsResponse,
} from '@lucidity/shared';
import { z } from 'zod';

export const CONTRIBUTIONS_QUERY = `query LucidityContributions {
  viewer {
    databaseId login
    contributionsCollection {
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount contributionLevel } }
      }
    }
  }
}`;

const GraphResponse = z.object({
  errors: z.array(z.unknown()).optional(),
  data: z
    .object({
      viewer: z.object({
        databaseId: z.number().int(),
        login: z.string(),
        contributionsCollection: z.object({
          contributionCalendar: z.object({
            totalContributions: z.number().int().nonnegative(),
            weeks: GitHubContributionSnapshotSchema.shape.weeks,
          }),
        }),
      }),
    })
    .nullable()
    .optional(),
});

export class GitHubFetchError extends Error {
  constructor(
    public reconnect = false,
    public retryAt = 0,
  ) {
    super('GitHub contributions could not be refreshed');
  }
}

/** Only the token's owner can be queried. A client never supplies a GitHub login. */
export async function fetchGitHubContributions(
  token: string,
  providerUserId: string,
  fetcher: typeof fetch = fetch,
  now = Date.now,
): Promise<GitHubContributionSnapshot> {
  const response = await fetcher('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'Lucidity',
    },
    body: JSON.stringify({ query: CONTRIBUTIONS_QUERY }),
    signal: AbortSignal.timeout(15_000),
  });
  const retryAfter = Number(response.headers.get('retry-after'));
  const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000;
  const retryAt = Math.max(
    now() + GITHUB_RETRY_MS,
    Number.isFinite(retryAfter) ? now() + retryAfter * 1000 : 0,
    response.headers.get('x-ratelimit-remaining') === '0' &&
      Number.isFinite(reset)
      ? reset
      : 0,
  );
  if (!response.ok)
    throw new GitHubFetchError(response.status === 401, retryAt);
  const parsed = GraphResponse.safeParse(await response.json());
  if (
    !parsed.success ||
    parsed.data.errors?.length ||
    !parsed.data.data?.viewer
  ) {
    throw new GitHubFetchError(false, retryAt);
  }
  const viewer = parsed.data.data.viewer;
  if (String(viewer.databaseId) !== providerUserId)
    throw new GitHubFetchError(true, retryAt);
  return GitHubContributionSnapshotSchema.parse({
    login: viewer.login,
    fetchedAt: now(),
    ...viewer.contributionsCollection.contributionCalendar,
  });
}

export type ContributionCacheRecord = {
  snapshot: GitHubContributionSnapshot | null;
  refreshAfter: number;
  refreshing: boolean;
  reconnect: boolean;
};

export interface ContributionCache {
  read(): Promise<ContributionCacheRecord>;
  claim(now: number, expectedRefreshAfter?: number): Promise<string | null>;
  finish(
    lease: string,
    snapshot: GitHubContributionSnapshot | null,
    refreshAfter: number,
    reconnect: boolean,
  ): Promise<void>;
}

/** Keep the last good calendar on failures; the database lease coalesces devices/processes. */
export async function getGitHubContributions(
  cache: ContributionCache,
  load: () => Promise<GitHubContributionSnapshot>,
  now = Date.now,
  refresh = false,
): Promise<GitHubContributionsResponse> {
  const fromRecord = (
    record: ContributionCacheRecord,
  ): GitHubContributionsResponse => ({
    snapshot: record.snapshot,
    retryAt: record.refreshAfter,
    status: record.refreshing
      ? 'refreshing'
      : record.reconnect
        ? 'reconnect'
        : record.snapshot &&
            now() < record.snapshot.fetchedAt + GITHUB_REFRESH_MS
          ? 'ready'
          : 'unavailable',
  });
  const record = await cache.read();
  // Only a successful snapshot's normal freshness window may be bypassed.
  // Failure cooldowns and active leases must still be respected.
  const refreshReady =
    refresh &&
    !record.refreshing &&
    !record.reconnect &&
    record.snapshot !== null &&
    now() >= record.snapshot.fetchedAt + 60_000 &&
    record.refreshAfter === record.snapshot.fetchedAt + GITHUB_REFRESH_MS;
  if (record.refreshAfter > now() && !refreshReady) return fromRecord(record);
  const lease = await cache.claim(
    now(),
    refreshReady ? record.refreshAfter : undefined,
  );
  if (!lease) return fromRecord(await cache.read());
  try {
    const snapshot = await load();
    await cache.finish(
      lease,
      snapshot,
      snapshot.fetchedAt + GITHUB_REFRESH_MS,
      false,
    );
  } catch (error) {
    await cache.finish(
      lease,
      null,
      Math.max(
        now() + GITHUB_RETRY_MS,
        error instanceof GitHubFetchError ? error.retryAt : 0,
      ),
      error instanceof GitHubFetchError && error.reconnect,
    );
  }
  return fromRecord(await cache.read());
}
