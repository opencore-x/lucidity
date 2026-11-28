import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { usePullToRefresh } from '../hooks/usePullToRefresh';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// Exercise the real Notes route and refresh hook. Native scroll geometry is not simulated.
function fixture() {
  const requests: { resolve(value?: unknown): void; reject(error: Error): void }[] = [];
  const query = {
    data: [], isLoading: false, isRefetching: false, error: undefined as Error | undefined,
    refetch: () => new Promise((resolve, reject) => { requests.push({ resolve, reject }); }),
  };
  const control = (name: string) => function NativeControl(props: any) {
    return React.createElement(name, props);
  };
  const mocks: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': jsx, 'react-native': { Alert: { alert() {} } },
    'expo-router': { Stack: { Screen: () => null }, useRouter: () => ({ push() {} }), useLocalSearchParams: () => ({}) },
    '@/components/native/notes-header-actions': { NotesHeaderActions: control('Header') },
    '@/components/native/vault-file-drawer': { VaultFileDrawer: control('Drawer') },
    '@/components/native/vault-browser': { VaultBrowser: control('Browser') },
    '@/components/tabbar/chrome': { useChromeInsets: () => ({ bottom: 100 }) },
    '@/hooks/useNotes': { useVaultFiles: () => query, useImportVaultFiles: () => ({}), useWriteNote: () => ({}) },
    '@/hooks/useNoteDeletion': { useNoteDeletion: () => ({}) },
    '@/hooks/usePullToRefresh': { usePullToRefresh },
    '@/lib/notes': { notesBackend: { storage: 'icloud' } },
    '@/lib/vault-search/notes': { notesSearch: {} },
    '@/lib/vault-search/selection': { selectNoteSearchMatch() {} },
  };
  const exports: any = {};
  const code = ts.transpileModule(readFileSync(new URL('../app/(tabs)/(dashboard)/notes.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  runInNewContext(code, { exports, require(name: string) { assert.ok(name in mocks, name); return mocks[name]; } });
  let tree: ReactTestRenderer;
  return {
    query, requests,
    props: (name: 'Browser' | 'Drawer') => tree.root.findByType(name as any).props,
    async mount() { await act(async () => { tree = create(React.createElement(exports.default)); }); },
    async update() { await act(async () => { tree.update(React.createElement(exports.default)); }); },
    async pull(name: 'Browser' | 'Drawer') { await act(async () => { tree.root.findByType(name as any).props.onRefresh(); }); },
    async dispose() { await act(async () => { tree.unmount(); }); },
  };
}

test('opening with cached data and foreground refetches never start a native pull refresh', async () => {
  const f = fixture();
  f.query.isRefetching = true;
  await f.mount();
  try {
    for (const isRefetching of [true, false, true, false]) {
      f.query.isRefetching = isRefetching;
      await f.update();
      assert.equal(f.props('Browser').refreshing, false);
      assert.equal(f.props('Drawer').refreshing, false);
    }
    assert.equal(f.requests.length, 0);
  } finally { await f.dispose(); }
});

test('a user pull lasts until settlement, deduplicates gestures and affects only its own list', async () => {
  const f = fixture(); await f.mount();
  try {
    await f.pull('Browser');
    await f.pull('Browser');
    assert.equal(f.requests.length, 1);
    assert.equal(f.props('Browser').refreshing, true);
    assert.equal(f.props('Drawer').refreshing, false);
    // Query flags may change independently, including background invalidation after this pull.
    f.query.isRefetching = true; await f.update();
    await act(async () => { f.requests[0].resolve(); });
    assert.equal(f.props('Browser').refreshing, false);
    await f.pull('Drawer');
    assert.equal(f.props('Browser').refreshing, false);
    assert.equal(f.props('Drawer').refreshing, true);
    await act(async () => { f.requests[1].resolve(); });
    assert.equal(f.props('Drawer').refreshing, false);
  } finally { await f.dispose(); }
});

test('failed pulls stop the spinner, preserve the query error and allow retry', async () => {
  const f = fixture(); await f.mount();
  try {
    await f.pull('Browser');
    f.query.error = new Error('iCloud is unavailable');
    await act(async () => { f.requests[0].reject(f.query.error!); });
    await f.update();
    assert.equal(f.props('Browser').refreshing, false);
    assert.equal(f.props('Browser').error, 'iCloud is unavailable');
    await f.pull('Browser');
    assert.equal(f.requests.length, 2);
    assert.equal(f.props('Browser').refreshing, true);
    await act(async () => { f.requests[1].resolve(); });
    assert.equal(f.props('Browser').refreshing, false);
  } finally { await f.dispose(); }
});
