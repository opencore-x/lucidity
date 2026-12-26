import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { URL } from 'node:url';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestInstance } from 'react-test-renderer';
import ts from 'typescript';
import type { AskMessage } from '@/hooks/useLucidAsk';
import * as chatTranscript from './chat-transcript';
import { useVisibleQueue } from '../hooks/useVisibleQueue';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function load(path: string, modules: Record<string, unknown>) {
  const exports: Record<string, any> = {};
  const output = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  new Function('exports', 'require', output)(exports, (name: string) => modules[name] ?? {});
  return exports;
}

const waiting = (id: string, patch: Partial<AskMessage> = {}): AskMessage =>
  ({ id, requestId: id, role: 'lucid', text: '', state: 'queued', ...patch });

function mount(t: TestContext, platform: 'ios' | 'android', messages: AskMessage[], onResume: (id: string) => Promise<void>) {
  const alert = t.mock.fn();
  const reactNative = { View: 'View', Text: 'Text', Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator',
    Alert: { alert }, Platform: { OS: platform } };
  const names = ['VStack', 'HStack', 'Button', 'Image', 'Text', 'ProgressView', 'Spacer', 'Menu', 'Divider', 'ScrollView'];
  const shared = load('../components/native/lucidChatShared.ts', {
    react: React, 'react-native': reactNative, '@/lib/chat-transcript': chatTranscript,
    '@lucidity/shared/chat-activity': { THINKING_WORDS: [] },
  });
  const { QueueStrip } = load(`../components/native/queued-messages${platform === 'ios' ? '' : '.android'}.tsx`, {
    react: React, 'react/jsx-runtime': jsx, 'react-native': reactNative,
    '@expo/ui/swift-ui': Object.fromEntries(names.map(name => [name, name])),
    '@/lib/ui/modifiers': new Proxy({ shapes: { rectangle: () => null } } as Record<string, unknown>,
      { get: (target, name: string) => target[name] ?? ((value: unknown) => ({ name, value })) }),
    '@/lib/androidTheme': { ANDROID_ACCENT: { dark: '#fff' }, SURFACES: { dark: {} } },
    '@/lib/theme': { COLORS: { dark: {} } },
    '@/lib/icons/sfToLucide': { SfIcon: 'SfIcon' },
    '@/hooks/useVisibleQueue': { useVisibleQueue },
    '@/lib/chat-transcript': chatTranscript,
    './lucidChatShared': shared,
  });
  let renderer!: ReturnType<typeof create>;
  act(() => { renderer = create(<QueueStrip messages={messages} scheme="dark" onResume={onResume} />); });
  t.after(() => act(() => renderer.unmount()));
  const resume = (): ReactTestInstance | undefined => renderer.root.findAll(node => typeof node.type === 'string' && (node.props.testID === 'queue-resume' ||
    node.props.modifiers?.some((m: { name?: string; value?: unknown }) => m.name === 'accessibilityIdentifier' && m.value === 'queue-resume')))[0];
  const text = () => renderer.root.findAll(node => String(node.type) === 'Text').map(node => [node.props.children].flat().join(''));
  return { resume, text, alert };
}

for (const platform of ['ios', 'android'] as const) {
  test(`${platform}: a paused queue says why, resumes once per tap and reports a failure`, async t => {
    const calls: string[] = [];
    let fail!: (error: Error) => void;
    const view = mount(t, platform, [waiting('a', { paused: true, note: 'Not sent.' })], id => {
      calls.push(id);
      return new Promise((_resolve, reject) => { fail = reject; });
    });
    assert.ok(view.text().includes('1 paused'));
    assert.ok(view.text().includes('Not sent.'));
    const press = view.resume()!.props.onPress as () => void;
    act(() => { press(); press(); });
    assert.deepEqual(calls, ['a']);
    await act(async () => { fail(new Error('Your computer is not connected.')); });
    assert.deepEqual(view.alert.mock.calls[0]!.arguments, ['Could not resume the queue', 'Your computer is not connected.']);
    act(() => { (view.resume()!.props.onPress as () => void)(); });
    assert.deepEqual(calls, ['a', 'a']);
  });

  test(`${platform}: waiting for internet offers no Resume`, t => {
    const view = mount(t, platform, [waiting('a', { waiting: true, note: 'Waiting for internet.' })], async () => {});
    assert.ok(view.text().includes('1 waiting for internet'));
    assert.equal(view.resume(), undefined);
  });
}

test('a paused queue shows the reply notices it is holding', t => {
  const notice = waiting('a', { paused: true, agentHandoff: { continuationOf: 'x' } as AskMessage['agentHandoff'] });
  let shown: AskMessage[] = [];
  function Probe() { shown = useVisibleQueue([notice]); return null; }
  let renderer!: ReturnType<typeof create>;
  act(() => { renderer = create(<Probe />); });
  t.after(() => act(() => renderer.unmount()));
  assert.equal(shown.length, 1);
});
