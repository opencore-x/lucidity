import { before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
      await database.delete(schema.githubConnections);
      delete process.env.GITHUB_CLIENT_ID;
      delete process.env.GITHUB_CLIENT_SECRET;
      delete process.env.GITHUB_TOKEN_ENCRYPTION_KEY;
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

    test('manual refresh claims a ready snapshot once and cannot steal its lease', async () => {
      const caches = await Promise.all(
        Array.from({ length: 5 }, () => cacheFor(ALICE.id, 'account-a')),
      );
      const first = (await caches[0].claim(time))!;
      const refreshAfter = time + GITHUB_REFRESH_MS;
      await caches[0].finish(first, snapshot, refreshAfter, false);
      const leases = await Promise.all(
        caches.map((cache) => cache.claim(time + 60_000, refreshAfter)),
      );
      assert.equal(leases.filter(Boolean).length, 1);
      assert.equal(await caches[0].claim(time + 60_001, refreshAfter), null);
      const updated = { ...snapshot, fetchedAt: time + 60_000, totalContributions: 7 };
      await caches[0].finish(
        leases.find(Boolean)!, updated, updated.fetchedAt + GITHUB_REFRESH_MS, false,
      );
      assert.equal(await caches[0].claim(time + 60_002, refreshAfter), null);
      assert.equal((await caches[0].read()).snapshot?.totalContributions, 7);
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

    test('HTTP caches contributions and manual refresh retrieves a changed graph', async (t) => {
      let now = time;
      t.mock.method(Date, 'now', () => now);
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
                  totalContributions: snapshot.totalContributions + fetches - 1,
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
        now += 60_000;
        await app.request('/github/contributions');
        assert.equal(fetches, 1);
        const refreshed = await app.request('/github/contributions?refresh=1');
        assert.equal((await refreshed.json()).snapshot.totalContributions, 4);
        assert.equal(tokenCalls(), 2);
        await app.request('/github/contributions?refresh=1');
        assert.equal(fetches, 2);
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

    function configureOAuth() {
      process.env.GITHUB_CLIENT_ID = 'oauth-client';
      process.env.GITHUB_CLIENT_SECRET = 'never-return-client-secret';
      process.env.GITHUB_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString(
        'base64',
      );
    }
    async function start(app: Hono) {
      const response = await app.request('/github/connect/start', {
        method: 'POST',
      });
      assert.equal(response.status, 200);
      const body = (await response.json()) as {
        authorizationUrl: string;
        redirectUrl: string;
      };
      assert.equal(body.redirectUrl, 'lucidity://github-connect');
      const url = new URL(body.authorizationUrl);
      assert.equal(url.origin, 'https://github.com');
      assert.equal(url.searchParams.get('scope'), 'read:user');
      assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
      return {
        state: url.searchParams.get('state')!,
        challenge: url.searchParams.get('code_challenge')!,
      };
    }
    const complete = (app: Hono, state: string) =>
      app.request('/github/connect/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: 'oauth-code', state }),
      });
    const tokens = {
      access_token: 'never-return-access-token',
      token_type: 'bearer',
      refresh_token: 'never-return-refresh-token',
      expires_in: 28800,
      refresh_token_expires_in: 15897600,
    };
    const graphBody = {
      data: {
        viewer: {
          databaseId: 42,
          login: snapshot.login,
          contributionsCollection: {
            contributionCalendar: {
              totalContributions: 3,
              weeks: snapshot.weeks,
            },
          },
        },
      },
    };

    test('all connection endpoints require authentication and missing config fails clearly', async () => {
      const anonymous = appFor(null).app;
      for (const [method, path] of [
        ['GET', '/connection'],
        ['DELETE', '/connection'],
        ['POST', '/connect/start'],
        ['POST', '/connect/complete'],
      ]) {
        assert.equal(
          (await anonymous.request('/github' + path, { method })).status,
          401,
        );
      }
      const app = appFor('clerk_alice', false).app;
      const response = await app.request('/github/connect/start', {
        method: 'POST',
      });
      assert.equal(response.status, 503);
      assert.match(await response.text(), /not available yet/);
    });

    test('the same GitHub identity can authorize two Lucidity users regardless of its email', async (t) => {
      configureOAuth();
      let challenge = '';
      let now = Date.now();
      let graphFetches = 0;
      t.mock.method(Date, 'now', () => now);
      t.mock.method(
        globalThis,
        'fetch',
        async (url: string, init?: RequestInit) => {
          if (String(url).endsWith('/access_token')) {
            const params = new URLSearchParams(init?.body as URLSearchParams);
            assert.equal(
              params.get('client_secret'),
              'never-return-client-secret',
            );
            assert.equal(
              params.get('redirect_uri'),
              'lucidity://github-connect',
            );
            assert.equal(
              createHash('sha256')
                .update(params.get('code_verifier')!)
                .digest('base64url'),
              challenge,
            );
            return Response.json(tokens);
          }
          if (String(url).endsWith('/user'))
            return Response.json({
              id: 42,
              login: snapshot.login,
              email: BOB.email,
            });
          graphFetches++;
          return Response.json(graphBody);
        },
      );
      const ids: string[] = [];
      for (const user of [ALICE, BOB]) {
        const app = appFor(`clerk_${user.handle}`, false).app;
        const attempt = await start(app);
        challenge = attempt.challenge;
        const response = await complete(app, attempt.state);
        assert.equal(response.status, 200);
        const body = await response.text();
        assert.doesNotMatch(body, /never-return|credentials|email/);
        const connected = JSON.parse(body);
        assert.equal(connected.source, 'github');
        ids.push(connected.id);
        const status = (await (
          await app.request('/github/connection')
        ).json()) as any;
        assert.deepEqual(status.connection, connected);
        const contributions = (await (
          await app.request('/github/contributions')
        ).json()) as any;
        assert.equal(contributions.snapshot.totalContributions, 3);
        const beforeRefresh = graphFetches;
        now += 60_000;
        await app.request('/github/contributions');
        assert.equal(graphFetches, beforeRefresh);
        const refreshed = await app.request('/github/contributions?refresh=1');
        assert.equal((await refreshed.json()).snapshot.fetchedAt, now);
        assert.equal(graphFetches, beforeRefresh + 1);
      }
      assert.notEqual(ids[0], ids[1]);
      const rows = await database.select().from(schema.githubConnections);
      assert.equal(rows.length, 2);
      assert.ok(
        rows.every(
          (row) =>
            row.githubUserId === '42' && row.credentials?.startsWith('v1.'),
        ),
      );
      assert.doesNotMatch(JSON.stringify(rows), /never-return/);
      assert.ok(
        rows.every((row) => !row.pendingVerifier && !row.pendingStateHash),
      );
      await appFor('clerk_alice', false).app.request('/github/connection', {
        method: 'DELETE',
      });
      const bobStatus = (await (
        await appFor('clerk_bob', false).app.request('/github/connection')
      ).json()) as any;
      assert.equal(bobStatus.connection.id, ids[1]);
    });

    test('state is bound to one Lucidity user, expires, and can only be consumed once', async (t) => {
      configureOAuth();
      let calls = 0;
      t.mock.method(globalThis, 'fetch', async (url: string) => {
        calls++;
        return Response.json(
          String(url).endsWith('/user')
            ? { id: 42, login: snapshot.login }
            : tokens,
        );
      });
      const alice = appFor('clerk_alice', false).app;
      const bob = appFor('clerk_bob', false).app;
      const first = await start(alice);
      assert.equal((await complete(bob, first.state)).status, 400);
      assert.equal((await complete(alice, 'x'.repeat(43))).status, 400);
      assert.equal(calls, 0);
      const concurrent = await Promise.all([
        complete(alice, first.state),
        complete(alice, first.state),
      ]);
      assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 400]);
      assert.equal(calls, 2);
      assert.equal((await complete(alice, first.state)).status, 400);
      const expired = await start(alice);
      await database
        .update(schema.githubConnections)
        .set({ pendingExpiresAt: new Date(0) })
        .where(schema.eq(schema.githubConnections.userId, ALICE.id));
      assert.equal((await complete(alice, expired.state)).status, 400);
      assert.equal(calls, 2);
    });

    test('a newer attempt or disconnect wins over an in-flight OAuth response', async (t) => {
      configureOAuth();
      const app = appFor('clerk_alice', false).app;
      let duringExchange = async () => {
        await start(app);
      };
      t.mock.method(globalThis, 'fetch', async (url: string) => {
        if (String(url).endsWith('/user'))
          return Response.json({ id: 42, login: snapshot.login });
        await duringExchange();
        return Response.json(tokens);
      });
      assert.equal((await complete(app, (await start(app)).state)).status, 400);
      duringExchange = async () => {
        await app.request('/github/connection', { method: 'DELETE' });
      };
      assert.equal((await complete(app, (await start(app)).state)).status, 400);
      const [row] = await database.select().from(schema.githubConnections);
      assert.equal(row.credentials, null);
    });

    test('token refresh rotates encrypted credentials once under the contribution lease', async (t) => {
      configureOAuth();
      let refreshes = 0;
      t.mock.method(
        globalThis,
        'fetch',
        async (url: string, init?: RequestInit) => {
          if (String(url).endsWith('/access_token')) {
            const params = new URLSearchParams(init?.body as URLSearchParams);
            if (params.get('grant_type') === 'refresh_token') {
              refreshes++;
              assert.equal(params.get('refresh_token'), tokens.refresh_token);
              return Response.json({
                ...tokens,
                access_token: 'rotated-access',
                refresh_token: 'rotated-refresh',
              });
            }
            return Response.json({ ...tokens, expires_in: 1 });
          }
          if (String(url).endsWith('/user'))
            return Response.json({ id: 42, login: snapshot.login });
          assert.equal(
            (init?.headers as Record<string, string>).Authorization,
            'Bearer rotated-access',
          );
          return Response.json(graphBody);
        },
      );
      const app = appFor('clerk_alice', false).app;
      assert.equal((await complete(app, (await start(app)).state)).status, 200);
      const responses = await Promise.all(
        Array.from({ length: 5 }, () => app.request('/github/contributions')),
      );
      assert.ok(responses.every((r) => r.status === 200));
      assert.equal(refreshes, 1);
      const final = (await (
        await app.request('/github/contributions')
      ).json()) as any;
      assert.equal(final.status, 'ready');
      assert.equal(final.snapshot.totalContributions, 3);
    });

    test('disconnect clears data and does not fall back to the GitHub sign-in identity', async () => {
      configureOAuth();
      const app = appFor('clerk_alice', true).app;
      assert.equal(
        (await app.request('/github/connection', { method: 'DELETE' })).status,
        204,
      );
      const status = (await (
        await app.request('/github/connection')
      ).json()) as any;
      assert.equal(status.connection, null);
      assert.deepEqual(
        await (await app.request('/github/contributions')).json(),
        { status: 'disconnected', snapshot: null, retryAt: 0 },
      );
    });

    test('upstream token errors never leak secrets or store an unverified identity', async (t) => {
      configureOAuth();
      t.mock.method(globalThis, 'fetch', async () =>
        Response.json({
          error: 'incorrect_client_credentials',
          error_description: 'never-return-client-secret',
        }),
      );
      const app = appFor('clerk_alice', false).app;
      const response = await complete(app, (await start(app)).state);
      assert.equal(response.status, 502);
      assert.doesNotMatch(await response.text(), /never-return/);
      const [row] = await database.select().from(schema.githubConnections);
      assert.equal(row.credentials, null);
      assert.equal(row.githubUserId, null);
    });

    test('a refreshed token for another GitHub identity cannot supply contributions', async (t) => {
      configureOAuth();
      let refreshed = false;
      let graphCalls = 0;
      t.mock.method(
        globalThis,
        'fetch',
        async (url: string, init?: RequestInit) => {
          if (String(url).endsWith('/access_token')) {
            const params = new URLSearchParams(init?.body as URLSearchParams);
            refreshed = params.get('grant_type') === 'refresh_token';
            return Response.json({
              ...tokens,
              expires_in: refreshed ? 28800 : 1,
            });
          }
          if (String(url).endsWith('/user'))
            return Response.json({
              id: refreshed ? 999 : 42,
              login: snapshot.login,
            });
          graphCalls++;
          return Response.json(graphBody);
        },
      );
      const app = appFor('clerk_alice', false).app;
      assert.equal((await complete(app, (await start(app)).state)).status, 200);
      const response = (await (
        await app.request('/github/contributions')
      ).json()) as any;
      assert.equal(response.status, 'reconnect');
      assert.equal(response.snapshot, null);
      assert.equal(graphCalls, 0);
    });
  },
);
