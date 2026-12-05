import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import jsxRuntime from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as shared from '@lucidity/shared';
import * as models from './agentModels';
import type { ModelEffortSlider as Slider } from '../components/native/ModelEffortSlider';

test('effort dragging previews supported stops and saves once on release', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const exports: { ModelEffortSlider?: typeof Slider } = {};
  const source = readFileSync(new URL('../components/native/ModelEffortSlider.tsx', import.meta.url), 'utf8');
  runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, require(name: string) {
    if (name === 'react') return React;
    if (name === 'react/jsx-runtime') return jsxRuntime;
    if (name === 'react-native') return { View: 'View', Text: 'Text', StyleSheet: { create: (value: unknown) => value } };
    if (name === 'expo-linear-gradient') return { LinearGradient: 'LinearGradient' };
    if (name === '@lucidity/shared') return shared;
    if (name === '@/lib/agentModels') return models;
    throw Error(`Unexpected import ${name}`);
  } });
  const SliderComponent = exports.ModelEffortSlider!;
  const changes: string[] = [];
  const props = {
    provider: 'codex' as const, model: { id: 'fixture', label: 'Fixture', efforts: ['low', 'xhigh'] },
    effort: 'auto', enabled: true, color: '#fff', muted: '#aaa', onChange: (value: string) => changes.push(value),
  };
  let tree!: ReactTestRenderer;
  const slider = () => tree.root.findByProps({ testID: 'model-effort-slider' }).props;
  const touch = (x: number) => ({ nativeEvent: { locationX: x } });
  try {
    await act(async () => { tree = create(React.createElement(SliderComponent, props)); });
    await act(async () => { slider().onLayout({ nativeEvent: { layout: { width: 224 } } }); });
    assert.equal(slider().accessibilityValue.max, 2);
    assert.equal(slider().onStartShouldSetResponder(), true);
    await act(async () => { slider().onResponderGrant(touch(12)); slider().onResponderMove(touch(112)); });
    assert.equal(slider().accessibilityValue.text, 'Low');
    assert.deepEqual(changes, []);
    await act(async () => { slider().onResponderTerminate(); });
    assert.equal(slider().accessibilityValue.text, 'Automatic');
    assert.deepEqual(changes, []);
    await act(async () => { slider().onResponderGrant(touch(112)); slider().onResponderRelease(touch(230)); });
    assert.deepEqual(changes, ['xhigh']);
    await act(async () => { slider().onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }); });
    assert.deepEqual(changes, ['xhigh', 'low']);
    await act(async () => { tree.update(React.createElement(SliderComponent, { ...props, enabled: false })); });
    assert.equal(slider().onStartShouldSetResponder(), false);
    assert.equal(slider().accessibilityState.disabled, true);
    await act(async () => { slider().onResponderRelease(touch(112)); });
    assert.deepEqual(changes, ['xhigh', 'low']);
  } finally {
    await act(async () => { tree?.unmount(); });
    delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
  }
});
