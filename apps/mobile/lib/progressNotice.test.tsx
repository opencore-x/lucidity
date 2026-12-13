import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';
import { URL } from 'node:url';
import * as React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
import { isActiveTurn } from './chat-transcript';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const require = createRequire(import.meta.url);
for (const platform of ['ios', 'android']) {
  test(`${platform}: ended turns have no progress card; active turns keep their controls`, async () => {
    const source = readFileSync(new URL(`../components/code/ProgressNotice${platform === 'android' ? '.android' : ''}.tsx`, import.meta.url), 'utf8');
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    let checks = 0, stops = 0;
    const exports: any = {};
    runInNewContext(code, { exports, require(name: string) {
      if (name === 'react/jsx-runtime') return require(name);
      if (name === '@expo/ui/swift-ui' || name === 'react-native') return { Text: 'Text', VStack: 'VStack', HStack: 'HStack', View: 'View', Button: 'Button', Pressable: 'Pressable', Image: 'Image' };
      if (name === '@/lib/ui/modifiers') return new Proxy({}, { get: (_, name) => (value: unknown) => ({ name, value }) });
      if (name === './progressNoticeState') return { progressTitles: { working: 'Working' }, useProgressActions: () => ({ check: () => checks++, stop: () => stops++ }) };
      if (name === '@/lib/fonts') return { FONTS: { regular: 'regular', medium: 'medium' } };
      if (name === '@/lib/androidTheme') return { SURFACES: { dark: { card: '#111' }, light: { card: '#eee' } } };
      throw new Error(`Unmocked ${name}`);
    } });
    const Card = exports.ProgressNotice;
    const props = { progress: { state: 'working', detail: 'Recent activity.', checkedAt: 0 }, requestId: 'test', dark: true };
    let root: any;
    for (const state of ['done', 'error', 'cancelled', 'incomplete', 'queued', undefined] as const) {
      await act(async () => { root = create(<Card {...props} active={isActiveTurn({ id: 'm', role: 'lucid', text: '', state })} />); });
      assert.equal(root.toJSON(), null, `no card for ${state}`);
      await act(async () => root.unmount());
    }
    await act(async () => { root = create(<Card {...props} active />); });
    const actions = root.root.findAllByType(platform === 'android' ? 'Pressable' : 'Button');
    assert.equal(actions.length, 2);
    await act(async () => { actions[0].props.onPress(); actions[1].props.onPress(); });
    assert.equal(checks, 1); assert.equal(stops, 1);
    await act(async () => root.update(<Card {...props} active readOnly />));
    assert.equal(root.root.findAllByType(platform === 'android' ? 'Pressable' : 'Button').length, 0);
    await act(async () => root.update(<Card {...props} active={false} />));
    assert.equal(root.toJSON(), null);
    await act(async () => root.unmount());
  });
}
