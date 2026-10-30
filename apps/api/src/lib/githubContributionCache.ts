import { and, eq, isNull, lte, ne, or, githubContributionCache } from '@lucidity/db';
import { GitHubContributionSnapshotSchema } from '@lucidity/shared';
import { uuidv7 } from 'uuidv7';
import { db } from './db.js';
import type { ContributionCache } from './githubContributions.js';

export async function contributionCacheFor(
  userId: string,
  externalAccountId: string,
): Promise<ContributionCache> {
  const table = githubContributionCache;
  await db
    .insert(table)
    .values({ userId, externalAccountId, refreshAfter: new Date(0) })
    .onConflictDoUpdate({
      target: table.userId,
      set: {
        externalAccountId,
        snapshot: null,
        refreshAfter: new Date(0),
        leaseId: null,
        lastStatus: 'ready',
      },
      setWhere: ne(table.externalAccountId, externalAccountId),
    });
  const identity = and(
    eq(table.userId, userId),
    eq(table.externalAccountId, externalAccountId),
  );
  return {
    async read() {
      const [row] = await db.select().from(table).where(identity);
      const parsed = GitHubContributionSnapshotSchema.safeParse(row?.snapshot);
      return {
        snapshot: parsed.success ? parsed.data : null,
        refreshAfter: row?.refreshAfter.getTime() ?? 0,
        refreshing: !!row?.leaseId,
        reconnect: row?.lastStatus === 'reconnect',
      };
    },
    async claim(now, expectedRefreshAfter) {
      const leaseId = uuidv7();
      const claimed = await db
        .update(table)
        .set({ leaseId, refreshAfter: new Date(now + 60_000) })
        .where(
          and(
            identity,
            or(
              lte(table.refreshAfter, new Date(now)),
              expectedRefreshAfter === undefined
                ? undefined
                : and(
                    eq(table.refreshAfter, new Date(expectedRefreshAfter)),
                    isNull(table.leaseId),
                    eq(table.lastStatus, 'ready'),
                  ),
            ),
          ),
        )
        .returning({ userId: table.userId });
      return claimed.length ? leaseId : null;
    },
    async finish(leaseId, snapshot, refreshAfter, reconnect) {
      await db
        .update(table)
        .set({
          ...(snapshot ? { snapshot } : {}),
          refreshAfter: new Date(refreshAfter),
          leaseId: null,
          lastStatus: reconnect ? 'reconnect' : 'ready',
        })
        .where(and(identity, eq(table.leaseId, leaseId)));
    },
  };
}
