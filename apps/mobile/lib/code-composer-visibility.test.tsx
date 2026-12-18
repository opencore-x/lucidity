import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { URL } from 'node:url';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import type { ChatSurface as NativeChatSurface } from '@/components/native/lucidChat';
import type { LucidComposerHandle } from '@/components/native/LucidComposer';
import { codeReplyMessageId } from './codeMessageReply';
import { agentCardContent, distinctAgentReports } from './agentMessagePresentation';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const source = ts.transpileModule(readFileSync(new URL('../components/native/lucidChat.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

type Modifier = { name: string; value: unknown };
type Props = React.ComponentProps<typeof NativeChatSurface>;
const isHost = (name: string) => (node: ReactTestInstance) => String(node.type) === name;

async function mount(t: TestContext) {
  const frames = new Map<number, () => void>();
  let frame = 0;
  const selectable = React.createContext<{ onReply?: (text: string) => void } | null>(null);
  const focus = t.mock.fn();
  const closeVoice = t.mock.fn();
  const select = t.mock.fn(() => true);
  const noOp = () => {};
  const modules: Record<string, unknown> = {
    react: React,
    'react/jsx-runtime': jsx,
    'react-native': { View: 'View', Text: 'Text', Pressable: 'Pressable', Modal: 'Modal', TextInput: 'TextInput', ScrollView: 'RNScrollView',
      Platform: { OS: 'ios', isPad: false }, useWindowDimensions: () => ({ width: 390 }) },
    'expo-clipboard': { setStringAsync: noOp },
    '@expo/ui/swift-ui': new Proxy({
      ContextMenu: Object.assign(({ children }: React.PropsWithChildren) => children, { Items: 'MenuItems', Trigger: 'MenuTrigger' }),
      useNativeState: () => React.useRef(null),
    }, { get: (values, name) => Reflect.get(values, name) ?? name }),
    '@/lib/ui/modifiers': new Proxy({
      Animation: { easeInOut: noOp }, shapes: { rectangle: noOp },
    }, { get: (values, name) => Reflect.get(values, name) ?? ((value: unknown) => ({ name, value })) }),
    './CodeSelectableText': {
      shouldSelectCodeText: (feature: string, readOnly: boolean) => feature === 'code' && !readOnly,
      CodeSelectionContext: selectable,
      CodeSelectableText: () => React.createElement('Selection', { onReply: React.useContext(selectable)?.onReply }),
    },
    '@/lib/codeMessageReply': { codeReplyMessageId },
    '@/lib/agentMessagePresentation': { agentCardContent, distinctAgentReports },
    '@/components/code/chat-attachments': { ChatAttachments: 'ChatAttachments' },
    '@/components/code/CodeReplyReference': { SentCodeReplyReference: 'SentCodeReplyReference' },
    './lucidChatShared': { FAB_DIAMETER: 48, TRANSCRIPT_INSET: 16, useCodeColumn: () => ({ gutter: 0 }) },
    '@/lib/responsive': { useIsLargeScreen: () => false },
    '@/stores/chatStopStore': { useChatStopStore: () => false },
    '@/lib/voice/tts/speaker': { useAloudSpeaking: () => false },
    '@/lib/perfMeter': { noteChatRender: noOp, perf: { add: noOp, set: noOp, scrolling: noOp, time: (_: string, callback: () => unknown) => callback() } },
    '@/lib/perfMonitor': { watchFrames: noOp },
    '@/lib/chat-transcript': { transcriptMessages: (messages: unknown) => messages },
    '@/hooks/useDockedKeyboard': { useDockedKeyboard: () => false },
    '@/hooks/useQueuedMessageEditing': { useQueuedMessageEditing: () => ({}) },
    '@/hooks/useOutboxQueue': { useOutboxQueue: () => ({ messages: [] }) },
    '@/components/native/queued-messages': { QueueStrip: 'QueueStrip' },
    '@/components/native/decisions': { DecisionProvider: 'DecisionProvider', DecisionDock: 'DecisionDock', DecisionDetails: 'DecisionDetails', useDecisionComposer: () => ({}) },
    '@/lib/theme': { COLORS: { dark: {} } },
    '@/components/native/LucidComposer': {
      LucidComposer: ({ ref }: { ref: React.Ref<LucidComposerHandle> }) => {
        const [text] = React.useState('Keep this draft');
        React.useImperativeHandle(ref, () => ({ focus, setText: noOp, dismissKeyboard: noOp }));
        return React.createElement('ComposerDraft', { text });
      },
    },
  };
  const exports = {} as { ChatSurface: typeof NativeChatSurface };
  new Function('exports', 'require', 'requestAnimationFrame', 'cancelAnimationFrame', source)(
    exports,
    (name: string) => modules[name] ?? {},
    (callback: () => void) => { frames.set(++frame, callback); return frame; },
    (id: number) => frames.delete(id),
  );
  const props: Props = {
    feature: 'code', emptyHint: '', scheme: 'dark', dark: true, sending: false,
    messages: [{ id: 'original', role: 'user', text: 'One paragraph\n\nTwo paragraphs',
      attachments: [{ id: 'sample', name: 'sample.txt', mediaType: 'text/plain', size: 1, sha256: 'a'.repeat(64), origin: 'upload' }],
      replyTo: { version: 1, conversationId: 'fixture', kind: 'reply', messageId: 'earlier', revision: 'a'.repeat(64) },
    }],
    codeReply: { draft: undefined, notice: undefined, scopeKey: 'fixture', canSelect: true, matching: true,
      select, prepare: () => undefined, open: noOp, remove: noOp, retry: undefined },
  };
  const voice = { active: true, open: true, recording: false, stopping: false, onOpen: noOp, onToggle: noOp, onClose: closeVoice };
  let view!: ReactTestRenderer;
  await act(() => { view = create(<exports.ChatSurface {...props} />); });
  t.after(() => act(() => view.unmount()));

  const modifiers = (node: ReactTestInstance) => node.props.modifiers as Modifier[];
  const scrollView = () => view.root.find(isHost('ScrollView'));
  const transcript = () => scrollView().findAll(isHost('VStack'))[0];
  const draft = () => view.root.find(isHost('ComposerDraft'));
  const hidden = () => {
    let node = draft().parent;
    while (node && !isHost('VStack')(node)) node = node.parent;
    assert.ok(node);
    return modifiers(node).find(item => item.name === 'disabled')?.value;
  };
  const scroll = (phase: string, remaining: number) => act(() => {
    const onScroll = modifiers(scrollView()).find(item => item.name === 'onScrollPhaseChange')?.value as
      (phase: string, geometry: { contentHeight: number; containerHeight: number; contentOffsetY: number }) => void;
    onScroll(phase, { contentHeight: 2500, containerHeight: 700, contentOffsetY: 1800 - remaining });
  });
  const press = (label: string) => act(() => view.root.findAll(isHost('Button'))
    .find(node => modifiers(node)?.some(item => item.name === 'accessibilityLabel' && item.value === label))!.props.onPress());
  const flushFocus = () => act(() => {
    for (const [id, callback] of frames) { frames.delete(id); callback(); }
  });
  const setVoice = (open: boolean) => act(() => view.update(<exports.ChatSurface {...props} voice={{ ...voice, open }} />));
  return { view, modifiers, transcript, draft, hidden, scroll, press, flushFocus, setVoice, select, focus, closeVoice };
}

test('iPhone Code hides on a drag and the reveal button focuses the same draft', async t => {
  const f = await mount(t);
  const draft = f.draft();
  await f.scroll('tracking', 500);
  await f.scroll('animating', 500);
  assert.equal(f.hidden(), false, 'touch-down and programmatic scrolling leave the composer alone');
  await f.scroll('interacting', 10);
  await f.scroll('idle', 500);
  assert.equal(f.hidden(), true, 'a slow drag can cross the threshold before reaching idle');
  await f.press('Show composer');
  assert.equal(f.hidden(), false);
  assert.equal(f.focus.mock.callCount(), 0, 'focus waits for the visible composer to commit');
  await f.flushFocus();
  assert.equal(f.focus.mock.callCount(), 1);
  assert.equal(f.draft(), draft);
  assert.equal(f.draft().props.text, 'Keep this draft');
  await f.scroll('interacting', 500);
  assert.equal(f.hidden(), true);
  await f.scroll('idle', 10);
  assert.equal(f.hidden(), false, 'settling at the newest message restores the composer');
});

test('selected Reply reveals the draft and voice does not modify the transcript gesture host', async t => {
  const f = await mount(t);
  const modifiers = f.modifiers(f.transcript()).map(item => item.name);
  assert.ok(!modifiers.includes('onTapGesture'));
  const attachment = f.view.root.find(isHost('ChatAttachments'));
  const reference = f.view.root.find(isHost('SentCodeReplyReference'));
  const reply = () => act(() => f.view.root.find(isHost('Selection')).props.onReply('One paragraph\n\nTwo'));
  await f.scroll('interacting', 500);
  await reply();
  assert.equal(f.hidden(), false);
  assert.deepEqual(f.select.mock.calls[0].arguments.slice(1), ['original', 'One paragraph\n\nTwo']);
  await f.flushFocus();
  assert.equal(f.focus.mock.callCount(), 1);

  await f.setVoice(true);
  await f.scroll('interacting', 500);
  assert.equal(f.hidden(), false);
  assert.deepEqual(f.modifiers(f.transcript()).map(item => item.name), modifiers);
  assert.equal(f.view.root.find(isHost('ChatAttachments')), attachment);
  assert.equal(f.view.root.find(isHost('SentCodeReplyReference')), reference);
  await f.press('Close voice mode');
  await f.setVoice(false);
  await f.scroll('idle', 500);
  assert.equal(f.closeVoice.mock.callCount(), 1);
  assert.equal(f.hidden(), false);
  await f.setVoice(true);
  await reply();
  await f.flushFocus();
  assert.equal(f.focus.mock.callCount(), 1, 'selected Reply waits for the voice field to close');
  await f.setVoice(false);
  await f.flushFocus();
  assert.equal(f.closeVoice.mock.callCount(), 2);
  assert.equal(f.focus.mock.callCount(), 2);
  assert.deepEqual(f.modifiers(f.transcript()).map(item => item.name), modifiers);
  assert.equal(f.view.root.find(isHost('ChatAttachments')), attachment);
  assert.equal(f.view.root.find(isHost('SentCodeReplyReference')), reference);
  assert.equal(f.draft().props.text, 'Keep this draft');
});
