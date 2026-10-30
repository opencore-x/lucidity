import { Hono, type Context } from 'hono';
import { getAuth } from '@hono/clerk-auth';
import { and, eq, githubContributionCache } from '@lucidity/db';
import { GitHubConnectCompleteSchema } from '@lucidity/shared';
import { getCurrentUser } from '../lib/auth.js';
import { db } from '../lib/db.js';
import { badRequestError } from '../lib/errors.js';
import { githubOAuthConfig } from '../lib/githubOAuth.js';
import {
  completeGitHubConnection,
  connectedGitHubToken,
  disconnectGitHubConnection,
  publicGitHubConnection,
  startGitHubConnection,
  storedGitHubConnection,
} from '../lib/githubConnection.js';
import { contributionCacheFor } from '../lib/githubContributionCache.js';
import {
  fetchGitHubContributions,
  getGitHubContributions,
  GitHubFetchError,
} from '../lib/githubContributions.js';

const router = new Hono();

router.use('*', async (c, next) => {
  c.header('Cache-Control', 'private, no-store');
  await next();
});

async function legacyConnection(c: Context, fallbackClerkId: string | null) {
  const clerkId = getAuth(c)?.userId ?? fallbackClerkId;
  const clerk = c.get('clerk');
  const user = clerkId ? await clerk.users.getUser(clerkId) : null;
  const account = user?.externalAccounts.find(
    (account) =>
      (account.provider === 'github' || account.provider === 'oauth_github') &&
      account.verification?.status === 'verified',
  );
  return { account, clerkId, clerk };
}

router.get('/connection', async (c) => {
  const user = await getCurrentUser(c);
  const stored = await storedGitHubConnection(user.id);
  const available = !!githubOAuthConfig();
  if (stored?.connectionId)
    return c.json({ available, connection: publicGitHubConnection(stored) });
  const { account } = await legacyConnection(c, user.clerkId);
  return c.json({
    available,
    connection: account
      ? { id: account.id, login: account.username ?? null, source: 'clerk' }
      : null,
  });
});

router.post('/connect/start', async (c) => {
  const user = await getCurrentUser(c);
  return c.json(await startGitHubConnection(user.id));
});

router.post('/connect/complete', async (c) => {
  const user = await getCurrentUser(c);
  const parsed = GitHubConnectCompleteSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success)
    throw badRequestError('Invalid GitHub callback. Please try again.');
  return c.json(
    await completeGitHubConnection(
      user.id,
      parsed.data.code,
      parsed.data.state,
    ),
  );
});

router.delete('/connection', async (c) => {
  const user = await getCurrentUser(c);
  await disconnectGitHubConnection(user.id);
  await db
    .delete(githubContributionCache)
    .where(eq(githubContributionCache.userId, user.id));
  return c.body(null, 204);
});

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
  const refresh = c.req.query('refresh') === '1';
  const stored = await storedGitHubConnection(user.id);
  if (stored?.connectionId) {
    if (!publicGitHubConnection(stored))
      return c.json({ status: 'disconnected', snapshot: null, retryAt: 0 });
    const cache = await contributionCacheFor(user.id, stored.connectionId);
    return c.json(
      await getGitHubContributions(
        cache,
        async () =>
          fetchGitHubContributions(
            await connectedGitHubToken(stored),
            stored.githubUserId!,
          ),
        Date.now,
        refresh,
      ),
    );
  }
  // Existing verified GitHub sign-ins remain readable, but new links use dedicated OAuth.
  const { account, clerkId, clerk } = await legacyConnection(c, user.clerkId);
  if (!account || !clerkId) {
    await db
      .delete(githubContributionCache)
      .where(eq(githubContributionCache.userId, user.id));
    return c.json({ status: 'disconnected', snapshot: null, retryAt: 0 });
  }
  const cache = await contributionCacheFor(user.id, account.id);
  const result = await getGitHubContributions(
    cache,
    async () => {
      const tokens = await clerk.users.getUserOauthAccessToken(clerkId, 'github');
      const token = tokens.data.find(
        (entry) => entry.externalAccountId === account.id,
      )?.token;
      if (!token) throw new GitHubFetchError(true);
      return fetchGitHubContributions(token, account.providerUserId);
    },
    Date.now,
    refresh,
  );
  return c.json(result);
});

export default router;
