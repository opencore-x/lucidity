import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { URL } from 'node:url';
import * as React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import * as ReactQuery from '@tanstack/react-query';
import {
  GITHUB_REFRESH_MS,
  type GitHubContributionsResponse,
} from '@lucidity/shared';
import ts from 'typescript';
import { githubRefreshDue } from '../lib/githubContributions';
import { githubContributionScope } from '../lib/auth/githubConnection';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

test('Deck invalidation refreshes a hydrated graph without clearing it and persists the result', async (t) => {
  const fetchedAt = Date.now();
  const saved: GitHubContributionsResponse = {
    status: 'ready',
    retryAt: fetchedAt + GITHUB_REFRESH_MS,
    snapshot: {
      login: 'alice',
      fetchedAt,
      totalContributions: 1,
      weeks: [
        {
          contributionDays: [
            {
              date: '2026-10-30',
              contributionCount: 1,
              contributionLevel: 'FIRST_QUARTILE',
            },
          ],
        },
      ],
    },
  };
  const updated: GitHubContributionsResponse = {
    ...saved,
    snapshot: { ...saved.snapshot!, totalContributions: 2 },
  };
  const client = new ReactQuery.QueryClient({
    defaultOptions: { queries: { gcTime: Infinity } },
  });
  let requests = 0;
  let finish!: (data: GitHubContributionsResponse) => void;
  let persisted: GitHubContributionsResponse | undefined;
  const modules: Record<string, unknown> = {
    react: React,
    'react-native': {
      AppState: {
        currentState: 'active',
        addEventListener: () => ({ remove() {} }),
      },
    },
    '@tanstack/react-query': ReactQuery,
    '@/api/github': {
      githubApi: {
        contributions: (_signal: AbortSignal, refresh: boolean) => {
          assert.equal(refresh, true);
          requests++;
          return new Promise<GitHubContributionsResponse>((resolve) => {
            finish = resolve;
          });
        },
      },
    },
    '@/lib/githubContributions': { githubRefreshDue },
    '@/lib/githubContributionStorage': {
      loadGitHubContributions: async () => saved,
      saveGitHubContributions: async (
        _scope: string,
        data: GitHubContributionsResponse,
      ) => {
        persisted = data;
      },
    },
    '@/stores/envStore': { API_URL: 'https://example.test' },
    '@/lib/auth/githubConnection': { githubContributionScope },
    './useGitHubConnection': {
      useGitHubConnection: () => ({
        data: { connection: { id: 'connection-a' } },
        userId: 'alice',
        isLoaded: true,
        isSuccess: true,
      }),
    },
  };
  const exports = {} as {
    useGitHubContributions: () => { data?: GitHubContributionsResponse };
  };
  runInNewContext(
    ts.transpileModule(
      readFileSync(
        new URL('./useGitHubContributions.ts', import.meta.url),
        'utf8',
      ),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
        },
      },
    ).outputText,
    {
      exports,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      require: (name: string) => {
        assert.ok(name in modules, name);
        return modules[name];
      },
    },
  );
  let observed: GitHubContributionsResponse | undefined;
  function Probe() {
    observed = exports.useGitHubContributions().data;
    return null;
  }
  let root!: ReactTestRenderer;
  t.after(async () => {
    await act(() => root.unmount());
    client.clear();
  });
  await act(async () => {
    root = create(
      React.createElement(
        ReactQuery.QueryClientProvider,
        { client },
        React.createElement(Probe),
      ),
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  assert.equal(observed?.snapshot?.totalContributions, 1);
  assert.equal(requests, 0, 'mount preserves the normal freshness window');
  let refreshing!: Promise<void>;
  await act(async () => {
    refreshing = client.invalidateQueries({
      queryKey: ['githubContributions'],
    });
  });
  assert.equal(requests, 1);
  assert.equal(
    observed?.snapshot?.totalContributions,
    1,
    'retain the graph during refresh',
  );
  await act(async () => {
    finish(updated);
    await refreshing;
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  assert.equal(observed?.snapshot?.totalContributions, 2);
  assert.deepEqual(persisted, updated);
  await act(async () => {
    await client.refetchQueries({ queryKey: ['githubContributions'] });
  });
  assert.equal(
    requests,
    1,
    'ordinary refetch returns to the persisted freshness policy',
  );
});
