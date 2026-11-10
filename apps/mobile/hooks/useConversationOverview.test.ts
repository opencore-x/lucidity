import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import * as ReactQuery from '@tanstack/react-query';
import { ConversationOverviewStateSchema, type ConversationOverviewState } from '@lucidity/shared';
import ts from 'typescript';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Result = ReturnType<typeof import('./useConversationOverview').useConversationOverview>;

async function setup(t: TestContext) {
  const client = new ReactQuery.QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const requests: { retry: boolean }[] = [];
  let resolve!: (value: { overviewState: ConversationOverviewState }) => void;
  let reject!: (error: Error) => void;
  let options!: ReactQuery.UseQueryOptions<ConversationOverviewState>;
  const modules: Record<string, unknown> = {
    react: React,
    '@clerk/clerk-expo': { useAuth: () => ({ userId: 'account' }) },
    '@tanstack/react-query': { useQuery: (value: typeof options) => {
      options = value;
      return ReactQuery.useQuery(value);
    } },
    '@lucidity/shared': { ConversationOverviewStateSchema },
    '@/lib/roomClient': { getSharedRoomClient: () => ({ workspaces: (request: { retry: boolean }) => {
      requests.push(request);
      return new Promise<{ overviewState: ConversationOverviewState }>((yes, no) => { resolve = yes; reject = no; });
    } }) },
    '@/stores/computerStore': {
      useComputerAvailability: () => ({ canSend: true }),
      useComputerStore: (select: (value: unknown) => unknown) => select({ account: 'account', presence: { computer: { id: 'computer' } } }),
    },
  };
  const exports = {} as { useConversationOverview: typeof import('./useConversationOverview').useConversationOverview };
  runInNewContext(ts.transpileModule(readFileSync(new URL('./useConversationOverview.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require: (name: string) => { assert.ok(name in modules, name); return modules[name]; } });
  let result!: Result;
  function Probe() {
    result = exports.useConversationOverview({ open: true, repoId: 'repo', workerId: null });
    return null;
  }
  let root!: ReactTestRenderer;
  await act(async () => { root = create(React.createElement(ReactQuery.QueryClientProvider, { client }, React.createElement(Probe))); });
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  const flush = () => new Promise(done => setTimeout(done, 10));
  return {
    requests,
    result: () => result,
    interval: () => {
      const query = client.getQueryCache().find<ConversationOverviewState>({ queryKey: options.queryKey })!;
      return typeof options.refetchInterval === 'function' ? options.refetchInterval(query) : options.refetchInterval;
    },
    finish: async (state: ConversationOverviewState | Error) => {
      await act(async () => { if (state instanceof Error) reject(state); else resolve({ overviewState: state }); await flush(); });
    },
    retry: async () => { await act(async () => { result.retry?.(); result.retry?.(); await flush(); }); },
    backgroundRead: async () => { await act(async () => { void client.refetchQueries(); await flush(); }); },
  };
}

test('a failed generation keeps Try again visible during reads and stops interval polling', async t => {
  const sheet = await setup(t);
  await sheet.finish({ status: 'error' });
  const notice = sheet.result().notice;
  assert.ok(notice);
  assert.equal(sheet.interval(), false);
  assert.equal(typeof sheet.result().retry, 'function');
  await sheet.backgroundRead();
  assert.equal(sheet.result().notice, notice);
  assert.equal(typeof sheet.result().retry, 'function', 'background fetching must not remove the button');
  await sheet.retry();
  assert.equal(sheet.requests.length, 2, 'a tap during a read must not cancel or duplicate it');
  await sheet.finish({ status: 'error' });
  await sheet.retry();
  assert.equal(sheet.requests.length, 3, 'rapid double taps start one retry');
  assert.equal(sheet.requests[2]?.retry, true);
  assert.equal(sheet.result().notice, notice);
  assert.equal(typeof sheet.result().retry, 'function');
  await sheet.finish({ status: 'updating' });
  assert.equal(sheet.result().notice, undefined);
  assert.equal(sheet.interval(), 3000, 'accepted generation resumes progress polling');
  await sheet.backgroundRead();
  assert.equal(sheet.requests[3]?.retry, false, 'progress reads do not regenerate the summary');
  await sheet.finish({ status: 'ready' });
});

test('a connection failure stops polling and remains retryable after another failed attempt', async t => {
  const sheet = await setup(t);
  await sheet.finish(new Error('Disconnected'));
  assert.ok(sheet.result().notice);
  assert.equal(sheet.interval(), false);
  assert.equal(typeof sheet.result().retry, 'function');
  await sheet.retry();
  assert.equal(sheet.requests.length, 2);
  assert.equal(sheet.requests[1]?.retry, true);
  await sheet.finish(new Error('Still disconnected'));
  assert.ok(sheet.result().notice);
  assert.equal(sheet.interval(), false);
  assert.equal(typeof sheet.result().retry, 'function');
});
