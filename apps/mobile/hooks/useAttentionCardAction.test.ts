import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import * as ReactQuery from '@tanstack/react-query';
import ts from 'typescript';
import * as taskCache from './taskCache';
import * as deletions from '../lib/pendingTaskDeletions';
import { useSheetStore } from '../stores/sheetStore';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function mountCard(t: TestContext, os: 'ios' | 'android') {
  const task = { id: 'attention-task' };
  const client = new ReactQuery.QueryClient();
  const sheet = useSheetStore.getState;
  const get = t.mock.fn(async () => task);
  const modules: Record<string, unknown> = {
    react: React,
    'react-native': { Platform: { OS: os }, Alert: { alert: assert.fail } },
    'expo-router': { useRouter: () => ({}), useFocusEffect: () => {} },
    '@tanstack/react-query': ReactQuery,
    '@/api/tasks': { tasksApi: { get } },
    '@/hooks/taskCache': taskCache,
    '@/lib/pendingTaskDeletions': deletions,
    '@/stores/sheetStore': { useSheetStore },
  };
  const hooks = {} as typeof import('./useAttentionCardAction');
  runInNewContext(ts.transpileModule(readFileSync(new URL('./useAttentionCardAction.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: hooks, require: (name: string) => modules[name] });

  let action!: ReturnType<typeof hooks.useAttentionCardAction>;
  function Card() {
    action = hooks.useAttentionCardAction(task.id);
    return null;
  }
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(React.createElement(ReactQuery.QueryClientProvider, { client }, React.createElement(Card)));
  });
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    sheet().resetState();
  });

  return {
    tap: () => act(async () => { action.onPress(); }),
    pending: () => action.pending,
    sheet, client, task, get,
  };
}

test('Open task on the same Deck card works again after native and requested dismissals', async t => {
  const { tap, pending, sheet, client, task, get } = await mountCard(t, 'ios');
  await tap();
  assert.equal(sheet().currentTask(), task);
  assert.equal(pending(), true);
  // A native dismissal can arrive without a separate close request.
  await act(async () => sheet().onDismissed());
  assert.equal(sheet().isPresented, false);
  assert.equal(pending(), false);
  client.setQueryData(taskCache.taskListKey({}), [task]);
  await tap();
  assert.equal(sheet().currentTask(), task, 'reopen the same task from the warmed list');

  await act(async () => sheet().closeSheet());
  assert.equal(pending(), true, 'wait for the native dismissal animation');
  await tap();
  assert.equal(sheet().isPresented, false);
  await act(async () => sheet().onDismissed());
  assert.equal(sheet().isPresented, false);
  assert.equal(pending(), false);
  await tap();
  assert.equal(sheet().currentTask(), task);
  assert.equal(sheet().isPresented, true);

  assert.equal(get.mock.callCount(), 1);
});

test('Android Deck can reopen a programmatically closed task without a dismissal callback', async t => {
  const { tap, pending, sheet } = await mountCard(t, 'android');
  await tap();
  assert.equal(pending(), true);
  await act(async () => sheet().closeSheet());
  assert.equal(pending(), false);
  await tap();
  assert.equal(sheet().isPresented, true);
});
