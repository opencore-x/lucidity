import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import * as ReactQuery from '@tanstack/react-query';
import ts from 'typescript';
import * as worktreeDelete from './worktreeDelete';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function load(path: string, modules: Record<string, unknown>): any {
  const output = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const exports = {};
  runInNewContext(output, {
    exports,
    require: (name: string) => {
      assert.ok(name in modules, `Unexpected dependency: ${name}`);
      return modules[name];
    },
  });
  return exports;
}

const row = { workerId: 'w1', repoId: 'repo', title: 'Fix search', state: 'archived', baseRef: 'origin/dev' };

async function hook(t: TestContext) {
  const client = new ReactQuery.QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const store = {
    account: 'account',
    presence: { computer: { id: 'mac' }, runtime: { features: ['workspaces', 'worktree-delete'] } },
  };
  const sent: { action: string; force?: boolean }[] = [];
  const alerts: { title: string; message: string; buttons: { onPress: () => void }[] }[] = [];
  const room = {
    availability: (feature: string) => ({ canSend: store.presence.runtime.features.includes(feature) }),
    workspaces: async (command: { action: string; force?: boolean }) => {
      if (command.action === 'list') return { workers: [row] };
      sent.push(command);
      return command.force ? { workers: [] } : { workers: [row], unmerged: { commits: 1, uncommitted: false } };
    },
  };
  const useComputerStore = Object.assign((select: (value: typeof store) => unknown) => select(store), {
    getState: () => store,
  });
  const { useArchivedWorktrees } = load('../components/code/use-archived-worktrees.ts', {
    react: React,
    'react-native': {
      Alert: {
        alert: (title: string, message: string, buttons: { onPress: () => void }[]) =>
          alerts.push({ title, message, buttons }),
      },
    },
    '@/lib/worktreeDelete': worktreeDelete,
    '@/lib/worktreeRestoreToast': { showWorktreeRestoredToast: () => {} },
    'expo-router': { useFocusEffect: () => {} },
    '@tanstack/react-query': ReactQuery,
    '@/lib/roomClient': { getSharedRoomClient: () => room },
    '@/stores/computerStore': { useComputerStore, useComputerAvailability: () => ({ canSend: true }) },
  });
  let result: any;
  function Probe() {
    result = useArchivedWorktrees('repo');
    return null;
  }
  const flush = () => act(async () => { await new Promise((done) => setTimeout(done, 10)); });
  let root!: ReactTestRenderer;
  const element = () =>
    React.createElement(ReactQuery.QueryClientProvider, { client }, React.createElement(Probe));
  await act(async () => { root = create(element()); });
  await flush();
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  return {
    store,
    sent,
    alerts,
    result: () => result,
    flush,
    rerender: async () => { await act(async () => root.update(element())); },
    answer: async (index: number, button: 0 | 1) => {
      await act(async () => alerts[index]!.buttons[button]!.onPress());
      await flush();
    },
  };
}

test('the archive list deletes only after both questions', async (t) => {
  const f = await hook(t);
  let done!: Promise<boolean>;
  await act(async () => { done = f.result().remove('w1'); });
  await f.flush();
  assert.equal(f.sent.length, 0);
  // A second tap while the first question is open does not stack another.
  assert.equal(await f.result().remove('w1'), false);
  assert.equal(f.alerts.length, 1);
  await f.answer(0, 1);
  assert.equal(f.alerts[1]!.message, "This worktree has 1 commit that isn't in dev. Delete anyway?");
  assert.deepEqual(f.sent.map((command) => !!command.force), [false]);
  await f.answer(1, 1);
  assert.equal(await done, true);
  assert.deepEqual(f.sent.map((command) => !!command.force), [false, true]);
  assert.equal(f.result().workers.length, 0);
});

test('a computer change while a question is open sends nothing more', async (t) => {
  const f = await hook(t);
  let done!: Promise<boolean>;
  await act(async () => { done = f.result().remove('w1'); });
  await f.answer(0, 1);
  f.store.presence = { ...f.store.presence, computer: { id: 'laptop' } };
  await f.answer(1, 1);
  assert.equal(await done, false);
  assert.deepEqual(f.sent.map((command) => !!command.force), [false]);
  assert.match(f.result().actionError, /Reconnect this computer/);
});

test('delete follows the computer’s worktree-delete feature', async (t) => {
  const f = await hook(t);
  assert.equal(f.result().canDelete, true);
  f.store.presence = { ...f.store.presence, runtime: { features: ['workspaces'] } };
  await f.rerender();
  assert.equal(f.result().canDelete, false);
  let done!: Promise<boolean>;
  await act(async () => { done = f.result().remove('w1'); });
  await f.answer(0, 1);
  assert.equal(await done, false);
  assert.equal(f.sent.length, 0);
});

for (const android of [false, true]) {
  test(`${android ? 'Android' : 'iOS'}: rows offer Delete only when the computer can`, async () => {
    const calls: string[] = [];
    const state = {
      workers: [{ ...row, branch: 'fix/search' }],
      canDelete: false,
      busy: false,
      connected: true,
      loading: false,
      summary: '1 worktrees',
      empty: '',
      searchBarOptions: {},
      refresh: () => {},
      restore: (id: string) => calls.push(`restore ${id}`),
      remove: (id: string) => calls.push(`delete ${id}`),
    };
    const native = (name: string) =>
      Object.assign((props: any) => React.createElement(name, props, props.children), { displayName: name });
    const Actions = native('Actions');
    const FlatList = (props: any) =>
      React.createElement('FlatList', null, props.data.map((item: typeof row) =>
        React.createElement(React.Fragment, { key: item.workerId }, props.renderItem({ item }))));
    const modifiers = Object.fromEntries(
      ['accessibilityLabel', 'buttonStyle', 'contentShape', 'disabled', 'font', 'foregroundStyle',
        'frame', 'lineLimit', 'listRowInsets', 'tint'].map((name) => [name, (value: unknown) => ({ [name]: value })])
    );
    const colors = { scheme: 'dark', red: '#f00', error: '#f00', accent: '#0f0', muted: '#888', text: '#fff', bg: '#000', border: '#222' };
    const { default: Screen } = load(
      `../components/code/archived-worktrees-screen${android ? '.android' : ''}.tsx`,
      {
        react: React,
        'react/jsx-runtime': jsx,
        'expo-router': { Stack: { Screen: () => null } },
        'react-native': { FlatList, ...Object.fromEntries(['ActivityIndicator', 'Pressable', 'Text', 'View'].map((name) => [name, native(name)])) },
        '@expo/ui/swift-ui': {
          ...Object.fromEntries(['Button', 'HStack', 'Host', 'Image', 'ProgressView', 'Section', 'Text', 'VStack'].map((name) => [name, native(name)])),
          SwipeActions: Object.assign(native('SwipeActions'), { Actions }),
        },
        '@/lib/ui/modifiers': { ...modifiers, shapes: { rectangle: () => ({}) } },
        '@/components/native/ListScreen': { ListScreen: native('ListScreen'), underTitle: () => ({}) },
        '@/components/native/ListBottomInset': { ListBottomInset: () => null },
        '@/components/automations/nativeRows': { useNativePalette: () => colors },
        '@/components/automations/controls': { useAutomationColors: () => colors },
        '@/components/tabbar/chrome': { useBarReserve: () => 0 },
        '@/lib/icons/sfToLucide': { SfIcon: native('SfIcon') },
        './use-archived-worktree-browser': { useArchivedWorktreeBrowser: () => state },
      }
    );
    const deletes = (tree: ReactTestRenderer) =>
      tree.root.findAll((node) => typeof node.type === 'string' &&
        (android ? !!node.props.accessibilityLabel?.startsWith('Delete ') : node.props.label === 'Delete'));
    let tree!: ReactTestRenderer;
    await act(async () => { tree = create(React.createElement(Screen)); });
    assert.equal(deletes(tree).length, 0);
    state.canDelete = true;
    await act(async () => tree.update(React.createElement(Screen)));
    const [button] = deletes(tree);
    assert.ok(button);
    // SwiftUI's destructive role would hide the row before either question is answered.
    assert.equal(button.props.role, undefined);
    await act(async () => button.props.onPress());
    assert.deepEqual(calls, ['delete w1']);
    await act(async () => tree.unmount());
  });
}
