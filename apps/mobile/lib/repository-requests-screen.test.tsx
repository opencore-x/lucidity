import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer, type ReactTestInstance } from 'react-test-renderer';
import ts from 'typescript';
import * as shared from '@lucidity/shared';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const textOf = (node: ReactTestInstance | string): string => typeof node === 'string' ? node : node.children.map(textOf).join('');
// Production interaction logic; native layout is not simulated by these controls.
function fixture() {
  const writes: any[] = [];
  const state: any = { data: { requests: [], destinations: [], projects: [] }, accountId: 'me', computerId: 'computer',
    busy: false, isPending: false, isRefetching: false, error: null, repos: [], targets: [], deliveryReady: true,
    clearMutationError() {}, refetch: async () => {}, act: async (input: unknown) => { writes.push(input); }, loadTargets: async () => {},
  };
  const native = (name: string) => {
    const Control = (props: any) => React.createElement(name, props, props.children);
    Control.displayName = name;
    return Control;
  };
  let options: any;
  const mocks: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': jsx, '@lucidity/shared': shared, uuidv7: { uuidv7: () => 'new-request' },
    'react-native': Object.fromEntries(['ScrollView', 'View', 'Text', 'Pressable', 'RefreshControl', 'Image'].map(name => [name, native(name)])),
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 62, bottom: 34, left: 0, right: 0 }) },
    'expo-router': { useRouter: () => ({ push() {} }), useLocalSearchParams: () => ({}),
      Stack: { Screen: ({ options: value }: any) => { options = value; return <>{value.headerLeft?.()}{value.headerRight?.()}</>; } } },
    '@expo/ui': { ...Object.fromEntries(['Host', 'Button', 'Text', 'TextInput'].map(name => [name, native(name)])),
      useNativeState: (value: string) => React.useRef({ value }).current },
    '@/hooks/useRepositoryRequests': { useRepositoryRequests: () => state, useRepositoryRequestImages: () => ({}) },
    '@/lib/imageAttachments': { pickFromLibrary: async () => [] },
    '@/hooks/useColorScheme': { useColorScheme: () => ({ colorScheme: 'dark' }) },
    '@/lib/theme': { COLORS: { dark: { foreground: '#fff', background: '#111', mutedForeground: '#aaa', border: '#333' } } },
    '@/lib/fonts': { NATIVE_FONTS: { bold: 'DMSans-Bold' } },
    './RNMonogram': { RNMonogram: native('Monogram') }, './HeaderGlassButton': { HeaderGlassButton: native('HeaderButton') },
  };
  const exports: any = {};
  const code = ts.transpileModule(readFileSync(new URL('../components/native/RepositoryRequestsScreen.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  runInNewContext(code, { exports, require: (name: string) => { assert.ok(name in mocks, name); return mocks[name]; } });
  let tree!: ReactTestRenderer;
  return { state, writes, options: () => options, root: () => tree.root,
    async mount() { await act(async () => { tree = create(React.createElement(exports.default)); }); },
    async update() { await act(async () => tree.update(React.createElement(exports.default))); },
    async dispose() { await act(async () => tree.unmount()); },
    async press(node: ReactTestInstance) { assert.ok(!node.props.disabled); await act(async () => node.props.onPress()); },
    header(label: string) { return tree.root.findAllByType('HeaderButton' as any).find(node => node.props.accessibilityLabel === label)!; },
    control(label: string) { return tree.root.findAll(node => ['Pressable', 'Button'].includes(node.type as string)).find(node => textOf(node) === label)!; },
  };
}

test('header create/back and empty-inbox sharing navigate without sending; loading/error states stay distinct', async () => {
  const f = fixture(); await f.mount();
  try {
    assert.equal(f.options().headerBackButtonDisplayMode, 'minimal');
    assert.equal(f.root().findByType('ScrollView' as any).props.contentInsetAdjustmentBehavior, 'never');
    await f.press(f.control('Manage sharing')); assert.match(textOf(f.root()), /Accept requests from a project/);
    await f.press(f.header('New request')); assert.equal(f.options().title, 'New request');
    assert.match(textOf(f.root()), /Choose a teammate’s repository/); assert.equal(f.header('New request'), undefined);
    await f.press(f.header('Back to requests')); assert.match(textOf(f.root()), /Nothing sent yet/);
    assert.equal(f.options().headerLeft, undefined); assert.equal(f.writes.length, 0);
    await f.press(f.control('Inbox'));
    f.state.isPending = true; await f.update(); assert.doesNotMatch(textOf(f.root()), /No requests yet/);
    f.state.isPending = false; f.state.error = new Error('Offline'); await f.update();
    assert.match(textOf(f.root()), /Offline/); assert.doesNotMatch(textOf(f.root()), /No requests yet/);
    f.state.error = null; f.state.busy = true; await f.update();
    assert.match(textOf(f.root()), /No requests yet/); assert.equal(f.header('New request').props.disabled, true);
  } finally { await f.dispose(); }
});

test('review header returns to inbox and approval still requires an explicit worktree choice', async () => {
  const f = fixture();
  f.state.data.requests = [{ id: 'request', digest: 'digest', computerId: 'computer', sender: { id: 'teammate', name: 'Teammate' },
    recipient: { id: 'me', name: 'You' }, status: 'pending', projectName: 'Project', repoId: 'team/repo', prompt: 'Review the change' }];
  f.state.targets = [{ id: 'worktree', title: 'Feature', branch: 'feature', target: { workerId: 'worker' } }];
  await f.mount();
  try {
    await f.press(f.root().findAllByType('Pressable' as any).find(node => textOf(node).includes('Review the change'))!);
    assert.equal(f.options().title, 'Review request'); assert.equal(f.control('Approve & queue').props.disabled, true);
    await f.press(f.control('Feature\nfeature')); await f.press(f.control('Approve & queue'));
    assert.equal(f.writes.length, 1); assert.equal(f.writes[0].path, '/request/approve');
    assert.equal(f.writes[0].body.digest, 'digest'); assert.equal(f.writes[0].body.target.workerId, 'worker');
    await f.press(f.header('Back to requests')); assert.equal(f.options().title, 'Repository requests');
  } finally { await f.dispose(); }
});
