import { Hono } from 'hono';
import { getAuth } from '@hono/clerk-auth';
import { and, eq, githubContributionCache } from '@lucidity/db';
import { getCurrentUser } from '../lib/auth.js';
import { db } from '../lib/db.js';
import { contributionCacheFor } from '../lib/githubContributionCache.js';
import {
  fetchGitHubContributions,
  getGitHubContributions,
  GitHubFetchError,
} from '../lib/githubContributions.js';

const router = new Hono();

// A successful OAuth reauthorization may repair the token before its failure cooldown ends.
// This only releases reconnect failures; it cannot bypass the healthy 12-hour cache.
router.post('/reconnected', async (c) => {
  const user = await getCurrentUser(c);
  await db
    .update(githubContributionCache)
    .set({ refreshAfter: new Date(0), lastStatus: 'ready' })
    .where(
      and(
        eq(githubContributionCache.userId, user.id),
        eq(githubContributionCache.lastStatus, 'reconnect'),
      ),
    );
  return c.body(null, 204);
});

router.get('/contributions', async (c) => {
  const user = await getCurrentUser(c);
  c.header('Cache-Control', 'private, no-store');
  // Use the authenticated Clerk instance during the old/new identity migration.
  const clerkId = getAuth(c)?.userId ?? user.clerkId;
  const clerk = c.get('clerk');
  const clerkUser = clerkId ? await clerk.users.getUser(clerkId) : null;
  const account = clerkUser?.externalAccounts.find(
    (account) =>
      (account.provider === 'github' || account.provider === 'oauth_github') &&
      account.verification?.status === 'verified',
  );
  if (!account || !clerkId) {
    await db
      .delete(githubContributionCache)
      .where(eq(githubContributionCache.userId, user.id));
    return c.json({ status: 'disconnected', snapshot: null, retryAt: 0 });
  }
  const cache = await contributionCacheFor(user.id, account.id);
  const result = await getGitHubContributions(cache, async () => {
    const tokens = await clerk.users.getUserOauthAccessToken(clerkId, 'github');
    const token = tokens.data.find(
      (entry) => entry.externalAccountId === account.id,
    )?.token;
    if (!token) throw new GitHubFetchError(true);
    return fetchGitHubContributions(token, account.providerUserId);
  });
  return c.json(result);
});

export default router;
