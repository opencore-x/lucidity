import { before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import {
  hasDb,
  setTestEnv,
  resetDatabase,
  ALICE,
  BOB,
} from '../test/harness.js';
import { isAppError } from '../lib/errors.js';
import {
  GITHUB_REFRESH_MS,
  type GitHubContributionSnapshot,
} from '@lucidity/shared';

describe(
  'GitHub contributions HTTP and database cache',
  { skip: !hasDb && 'set TEST_DATABASE_URL' },
  () => {
    let database: (typeof import('../lib/db.js'))['db'];
    let schema: typeof import('@lucidity/db');
    let cacheFor: (typeof import('../lib/githubContributionCache.js'))['contributionCacheFor'];
    let router: Hono;
    const time = Date.UTC(2026, 8, 15);
    const snapshot: GitHubContributionSnapshot = {
      login: 'ankitsejwal',
      fetchedAt: time,
      totalContributions: 3,
      weeks: [
        {
          contributionDays: [
            {
              date: '2026-09-15',
              contributionCount: 3,
              contributionLevel: 'FIRST_QUARTILE',
            },
          ],
        },
      ],
    };

    before(async () => {
      setTestEnv();
      database = (await import('../lib/db.js')).db;
      schema = await import('@lucidity/db');
      await resetDatabase(
        database as unknown as { execute: (q: string) => Promise<unknown> },
      );
      cacheFor = (await import('../lib/githubContributionCache.js'))
        .contributionCacheFor;
      router = (await import('./github.js')).default;
      for (const user of [ALICE, BOB])
        await database
          .update(schema.users)
          .set({
            clerkId: `clerk_${user.handle}`,
            avatarUrl: 'https://example.test/avatar.png',
          })
          .where(schema.eq(schema.users.id, user.id));
    });
    beforeEach(async () => {
      await database.delete(schema.githubContributionCache);
    });

    test('only one process can claim an expired cache and old leases cannot overwrite a new one', async () => {
      const caches = await Promise.all(
        Array.from({ length: 8 }, () => cacheFor(ALICE.id, 'account-a')),
      );
      const leases = await Promise.all(
        caches.map((cache) => cache.claim(time)),
      );
      assert.equal(leases.filter(Boolean).length, 1);
      const winner = leases.find(Boolean)!;
      const renewed = await caches[0].claim(time + 60_001);
      assert.ok(renewed);
      await caches[0].finish(
        renewed,
        snapshot,
        time + GITHUB_REFRESH_MS,
        false,
      );
      await caches[0].finish(
        winner,
        { ...snapshot, totalContributions: 999 },
        time,
        false,
      );
      assert.equal((await caches[0].read()).snapshot?.totalContributions, 3);
      assert.equal(await caches[1].claim(time + 60_002), null);
    });

    test('account changes clear the old calendar and invalidate an in-flight response', async () => {
      const old = await cacheFor(ALICE.id, 'account-a');
      const lease = (await old.claim(time))!;
      const next = await cacheFor(ALICE.id, 'account-b');
      await old.finish(lease, snapshot, time + GITHUB_REFRESH_MS, false);
      assert.equal((await next.read()).snapshot, null);
      assert.ok(await next.claim(time));
    });

    function appFor(clerkId: string | null, connected = true) {
      let tokenCalls = 0;
      const app = new Hono();
      app.use('*', async (c, next) => {
        c.set('clerkAuth' as never, (() => ({ userId: clerkId })) as never);
        c.set(
          'clerk' as never,
          {
            users: {
              getUser: async () => ({
                externalAccounts: connected
                  ? [
                      {
                        id: `account-${clerkId}`,
                        provider: 'oauth_github',
                        providerUserId: '42',
                        verification: { status: 'verified' },
                      },
                    ]
                  : [],
              }),
              getUserOauthAccessToken: async () => {
                tokenCalls++;
                return {
                  data: [
                    {
                      externalAccountId: `account-${clerkId}`,
                      token: 'never-return-this-token',
                    },
                  ],
                };
              },
            },
          } as never,
        );
        await next();
      });
      app.onError((error, c) =>
        isAppError(error)
          ? c.json({ error: error.message }, error.statusCode)
          : c.json({ error: 'unexpected' }, 500),
      );
      app.route('/github', router);
      return { app, tokenCalls: () => tokenCalls };
    }

    test('route requires authentication', async () => {
      const { app, tokenCalls } = appFor(null);
      assert.equal((await app.request('/github/contributions')).status, 401);
      assert.equal(tokenCalls(), 0);
    });

    test('HTTP caches a real-shaped GitHub response and never exposes credentials', async () => {
      const { app, tokenCalls } = appFor('clerk_alice');
      const original = globalThis.fetch;
      let fetches = 0;
      globalThis.fetch = async () => {
        fetches++;
        return Response.json({
          data: {
            viewer: {
              databaseId: 42,
              login: snapshot.login,
              contributionsCollection: {
                contributionCalendar: {
                  totalContributions: snapshot.totalContributions,
                  weeks: snapshot.weeks,
                },
              },
            },
          },
        });
      };
      try {
        const first = await app.request('/github/contributions');
        assert.equal(first.status, 200);
        assert.equal(first.headers.get('cache-control'), 'private, no-store');
        const text = await first.text();
        assert.doesNotMatch(text, /never-return-this-token/);
        assert.equal(JSON.parse(text).snapshot.totalContributions, 3);
        assert.equal((await app.request('/github/contributions')).status, 200);
        assert.equal(tokenCalls(), 1);
        assert.equal(fetches, 1);
      } finally {
        globalThis.fetch = original;
      }
    });

    test('disconnecting clears the server snapshot; another user cannot see it', async () => {
      const cache = await cacheFor(ALICE.id, 'account-clerk_alice');
      const lease = (await cache.claim(time))!;
      await cache.finish(lease, snapshot, time + GITHUB_REFRESH_MS, false);
      const bob = appFor('clerk_bob', false);
      assert.deepEqual(
        await (await bob.app.request('/github/contributions')).json(),
        { status: 'disconnected', snapshot: null, retryAt: 0 },
      );
      assert.ok((await cache.read()).snapshot);
      await appFor('clerk_alice', false).app.request('/github/contributions');
      assert.equal((await cache.read()).snapshot, null);
    });

    test('reauthorization releases token failures without bypassing the healthy cache', async () => {
      const cache = await cacheFor(ALICE.id, 'account-clerk_alice');
      const lease = (await cache.claim(time))!;
      await cache.finish(lease, snapshot, time + GITHUB_REFRESH_MS, false);
      const { app } = appFor('clerk_alice');
      assert.equal(
        (await app.request('/github/reconnected', { method: 'POST' })).status,
        204,
      );
      assert.equal((await cache.read()).refreshAfter, time + GITHUB_REFRESH_MS);
      const nextLease = (await cache.claim(time + GITHUB_REFRESH_MS))!;
      await cache.finish(nextLease, null, time + 2 * GITHUB_REFRESH_MS, true);
      await app.request('/github/reconnected', { method: 'POST' });
      assert.equal((await cache.read()).refreshAfter, 0);
      assert.equal((await cache.read()).reconnect, false);
      assert.deepEqual((await cache.read()).snapshot, snapshot);
    });
  },
);
