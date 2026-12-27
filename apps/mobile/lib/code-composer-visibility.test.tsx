import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { URL } from 'node:url';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import MarkdownIt from 'markdown-it';
import type { ScrollGeometry, ScrollPhase } from '@expo/ui/swift-ui';
import { useTranscriptRows } from '../components/code/use-transcript-rows';
import { useHistoryScroll } from '../components/code/use-history-scroll';
import type { ChatSurface as NativeChatSurface } from '@/components/native/lucidChat';
import type { LucidComposerHandle } from '@/components/native/LucidComposer';
import { tabBarHiddenDuringScroll, useTabBarStore } from '@/stores/tabBarStore';
import { codeReplyMessageId } from './codeMessageReply';
import { agentCardContent, visibleCodeAgentMessages } from './agentMessagePresentation';
import * as codeTaskLinks from './codeTaskLinks';
import * as codeReferences from './codeReferences';
import * as chatTranscript from './chat-transcript';
import * as historyGap from './historyGap';
import * as turnRecovery from './turnRecovery';
import { HistoryPages, type WorkspaceSnapshot } from '@lucidity/shared';
import { checkoutMessages } from './checkoutHistory';
import { workerHistory, workerRunMessages } from './workerHistory';
import * as retryStatus from './retryStatus';
import { formatElapsed, orbStateForTurn, toolLineLabel } from '@lucidity/shared/chat-activity';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const compile = (path: string) => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const source = compile('../components/native/lucidChat.tsx');
const androidSource = compile('../components/native/lucidChat.android.tsx');

// Use the installed Expo event adapter. SwiftUI sends these through onGlobalEvent, not
// as two arguments to the modifier listener.
function expoModifierModule<T>(name: string, dependencies: Record<string, unknown> = {}): T {
  const exports = {} as T;
  new Function('exports', 'require', compile(`../node_modules/@expo/ui/src/swift-ui/modifiers/${name}.ts`))(
    exports, (path: string) => dependencies[path],
  );
  return exports;
}

const { onScrollPhaseChange, useScrollGeometryChange } = expoModifierModule<
  Pick<typeof import('@/lib/ui/modifiers'), 'onScrollPhaseChange' | 'useScrollGeometryChange'>
>('scrollObservation', {
  '../../State': { useWorkletProp: () => undefined }, './createModifier': expoModifierModule('createModifier'),
});
const { createViewModifierEventListener } = expoModifierModule<{
  createViewModifierEventListener: (modifiers: unknown[]) => {
    onGlobalEvent: (event: { nativeEvent: { onScrollPhaseChange: { phase: ScrollPhase; geometry: ScrollGeometry } } |
      { onScrollGeometryChange: ScrollGeometry } }) => void;
  };
}>('utils');

type Modifier = { name: string; value: unknown };
type Props = React.ComponentProps<typeof NativeChatSurface>;
type PagingView = { pages: HistoryPages; scope: string; revision: string };
const isHost = (name: string) => (node: ReactTestInstance) => String(node.type) === name;

const keyboard = {} as typeof import('../modules/composer-keyboard');
new Function('exports', 'require', compile('../modules/composer-keyboard/index.ts'))(
  keyboard, (name: string) => name === 'expo' ? { requireOptionalNativeModule: () => ({}) } : expoModifierModule('createModifier'),
);

async function mount(t: TestContext, { nativeSelection = true, wide = false, keyboardUp = false, isPad = false,
  messages, android = false, paging, reducedMotion = false, elapsedSeconds = 0 }: { nativeSelection?: boolean; wide?: boolean; keyboardUp?: boolean; isPad?: boolean;
    messages?: Props['messages']; android?: boolean; paging?: PagingView; reducedMotion?: boolean; elapsedSeconds?: number } = {}) {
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
      ActivityIndicator: 'ActivityIndicator', Image: 'RNImage',
      StyleSheet: { create: (styles: unknown) => styles, absoluteFillObject: {}, hairlineWidth: 1 },
      Animated: { Value: class { interpolate() { return 0; } }, timing: () => ({ start: noOp }), View: 'AnimatedView' },
      Easing: { inOut: noOp }, Keyboard: { isVisible: () => false, addListener: () => ({ remove: noOp }) },
      Platform: { OS: android ? 'android' : 'ios', isPad }, useWindowDimensions: () => ({ width: 390 }) },
    'expo-clipboard': { setStringAsync: noOp },
    'react-native-reanimated': { default: { View: 'AnimatedView', ScrollView: 'RNScrollView' }, FadeIn: { duration: noOp }, useReducedMotion: () => reducedMotion },
    'react-native-worklets': { scheduleOnUI: (callback: () => void) => callback() },
    '@expo/ui/swift-ui': new Proxy({
      ContextMenu: Object.assign(({ children }: React.PropsWithChildren) => children, { Items: 'MenuItems', Trigger: 'MenuTrigger' }),
      useNativeState: () => React.useRef(null),
      LazyVStack: 'VStack',
      withAnimation: (_animation: unknown, callback: () => void) => callback(),
    }, { get: (values, name) => Reflect.get(values, name) ?? name }),
    '@/components/code/use-transcript-rows': { useTranscriptRows },
    '@/components/code/use-history-scroll': { useHistoryScroll },
    '@/lib/historyGap': historyGap,
    '@/lib/ui/modifiers': new Proxy({
      Animation: { easeInOut: noOp }, shapes: { rectangle: noOp }, onScrollPhaseChange, useScrollGeometryChange,
    }, { get: (values, name) => Reflect.get(values, name) ?? ((value: unknown) => ({ name, value })) }),
    '@/lib/codeTaskLinks': codeTaskLinks,
    '../../modules/composer-keyboard': keyboard,
    './CodeSelectableText': {
      shouldSelectCodeText: (feature: string, readOnly: boolean) => nativeSelection && !isPad && feature === 'code' && !readOnly,
      CodeSelectionContext: selectable,
      CodeSelectableText: ({ fitUserMessageWidth }: { fitUserMessageWidth?: boolean }) =>
        React.createElement('Selection', { fitUserMessageWidth, onReply: React.useContext(selectable)?.onReply }),
    },
    './CodeAgentCard': { CodeAgentCard: 'CodeAgentCard', CodeAgentBubble: 'CodeAgentBubble' },
    './AgentIdentity': { AgentIdentity: 'AgentIdentity' },
    './ExpandableAgentMessage': { ExpandableAgentMessage: 'ExpandableAgentMessage' },
    '@/components/tabbar/chrome': { useChromeInsets: () => ({ safeAreaExtra: 0 }) },
    '@/lib/androidTheme': { ANDROID_ACCENT: { dark: '#fff' }, SURFACES: { dark: { card: '#222' } } },
    '@/lib/icons/sfToLucide': { SfIcon: 'SfIcon' },
    '@/components/native/MarkdownView': { MarkdownView: 'MarkdownView' },
    '@/components/native/thinking-orb': { ThinkingOrb: 'ThinkingOrb' },
    '@/hooks/useRevealedText': { useRevealedText: (text: string) => text },
    '@/hooks/useTurnConnectionNotice': { useTurnConnectionNotice: (m: Props['messages'][number]) =>
      !chatTranscript.isPendingTurn(m) && m.state !== 'interrupted' },
    '@/lib/retryStatus': retryStatus,
    '@/lib/workingLog': { workingLogText: noOp },
    '@/lib/codeMessageReply': { codeReplyMessageId },
    '@/lib/agentMessagePresentation': { agentCardContent, visibleCodeAgentMessages },
    '@/components/code/chat-attachments': { ChatAttachments: 'ChatAttachments' },
    '@/components/code/CodeReplyReference': { SentCodeReplyReference: 'SentCodeReplyReference' },
    './lucidChatShared': { FAB_DIAMETER: 48, TRANSCRIPT_INSET: 16, useCodeColumn: () => ({ gutter: 0, content: 358 }),
      useThinkingWord: () => 'Thinking', useElapsedSeconds: () => elapsedSeconds, orbStateForTurn, toolLineLabel, formatElapsed,
      turnStatusText: (_state: string, note?: string) => note },
    '@/lib/responsive': { useIsLargeScreen: () => wide },
    '@/stores/chatStopStore': { useChatStopStore: () => false },
    '@/stores/tabBarStore': { useTabBarStore },
    '@/lib/voice/tts/speaker': { useAloudSpeaking: () => false },
    '@/lib/perfMeter': { noteChatRender: noOp, perf: { add: noOp, set: noOp, scrolling: noOp, time: (_: string, callback: () => unknown) => callback() } },
    '@/lib/perfMonitor': { watchFrames: noOp },
    '@/lib/chat-transcript': chatTranscript,
    '@/lib/turnRecovery': turnRecovery,
    '@/hooks/useDockedKeyboard': { useDockedKeyboard: () => keyboardUp },
    '@/hooks/useQueuedMessageEditing': { useQueuedMessageEditing: () => ({}) },
    '@/hooks/useOutboxQueue': { useOutboxQueue: ({ focus }: { focus: () => void }) => ({ messages: [], onEdit: focus }) },
    '@/components/native/queued-messages': {
      QueueStrip: ({ onEdit, maxHeight }: { onEdit: () => void; maxHeight: number }) => {
        const [open, setOpen] = React.useState(true);
        return React.createElement('QueueStrip', { open, maxHeight, onEdit, toggle: () => setOpen(value => !value) });
      },
    },
    '@/components/native/decisions': { DecisionProvider: 'DecisionProvider', DecisionDock: 'DecisionDock', DecisionDetails: 'DecisionDetails', useDecisionComposer: () => ({ cardOpen: false }) },
    '@/lib/theme': { COLORS: { dark: { foreground: '#fff', background: '#111' } } },
    '@/components/native/LucidComposer': {
      LucidComposer: ({ ref }: { ref: React.Ref<LucidComposerHandle> }) => {
        const [text] = React.useState('Keep this draft');
        React.useImperativeHandle(ref, () => ({ focus, setText: noOp, dismissKeyboard: noOp }));
        return React.createElement('ComposerDraft', { text });
      },
    },
  };
  modules['@/components/native/lucidChatShared'] = modules['./lucidChatShared'];
  const recovery = {};
  new Function('exports', 'require', compile('../components/code/CodeHistoryRecovery.tsx'))(
    recovery, (name: string) => modules[name],
  );
  modules['@/components/code/CodeHistoryRecovery'] = recovery;
  const exports = {} as { ChatSurface: typeof NativeChatSurface };
  new Function('exports', 'require', 'requestAnimationFrame', 'cancelAnimationFrame', android ? androidSource : source)(
    exports,
    (name: string) => modules[name] ?? {},
    (callback: () => void) => { frames.set(++frame, callback); return frame; },
    (id: number) => frames.delete(id),
  );
  const history = {} as typeof import('./historyPages');
  new Function('exports', 'require', compile('./historyPages.ts'))(history, (name: string) =>
    name === 'expo-router' ? { useFocusEffect: (effect: React.EffectCallback) => React.useLayoutEffect(effect, [effect]) } : modules[name],
  );
  function PagedSurface({ paging, ...props }: Props & { paging?: PagingView }) {
    const olderHistory = history.useOlderHistory(paging!.pages, paging!.scope, paging!.revision);
    return <exports.ChatSurface {...props} olderHistory={olderHistory} />;
  }
  const Surface = paging ? PagedSurface : exports.ChatSurface;
  const props: Props = {
    feature: 'code', emptyHint: '', scheme: 'dark', dark: true, sending: true, bottomInset: 44,
    fab: <>{React.createElement('WorkspaceMenu')}{React.createElement('SessionActionsMenu')}</>,
    messages: messages ?? [{ id: 'original', role: 'user', text: 'One paragraph\n\nTwo paragraphs',
      attachments: [{ id: 'sample', name: 'sample.txt', mediaType: 'text/plain', size: 1, sha256: 'a'.repeat(64), origin: 'upload' }],
      replyTo: { version: 1, conversationId: 'fixture', kind: 'reply', messageId: 'earlier', revision: 'a'.repeat(64) },
    }],
    codeReply: { draft: undefined, notice: undefined, scopeKey: 'fixture', canSelect: true, matching: true,
      select, prepare: () => undefined, open: noOp, remove: noOp, retry: undefined },
  };
  const voice = { active: true, open: true, recording: false, stopping: false, onOpen: noOp, onToggle: noOp, onClose: closeVoice };
  let view!: ReactTestRenderer;
  useTabBarStore.getState().setHidden(false);
  const openTask = t.mock.fn((_url: string) => true);
  await act(() => { view = create(<codeTaskLinks.CodeTaskLinkContext.Provider value={openTask}>
    <Surface {...props} paging={paging} />
  </codeTaskLinks.CodeTaskLinkContext.Provider>); });
  let mounted = true;
  const unmount = () => act(() => { if (mounted) view.unmount(); mounted = false; });
  t.after(unmount);

  const modifiers = (node: ReactTestInstance) => node.props.modifiers as Modifier[];
  const scrollView = () => view.root.find(isHost('ScrollView'));
  const transcript = () => scrollView().findAll(isHost('VStack'))[0];
  const draft = () => view.root.find(isHost('ComposerDraft'));
  const queue = () => view.root.find(isHost('QueueStrip'));
  const parentStack = (child: ReactTestInstance) => {
    let node = child.parent;
    while (node && !isHost('VStack')(node)) node = node.parent;
    assert.ok(node);
    return node;
  };
  const hidden = (child = draft()) => modifiers(parentStack(child)).find(item => item.name === 'disabled')?.value;
  const measureQueue = (height: number) => act(() => {
    const measure = modifiers(parentStack(queue())).find(item => item.name === 'onGeometryChange')!.value as (size: { height: number }) => void;
    measure({ height });
  });
  const bottomReserve = () => {
    const target = scrollView().findAll(isHost('HStack')).find(node => modifiers(node)?.some(item => item.name === 'id' && item.value === 'transcript-bottom'))!;
    return (modifiers(target).find(item => item.name === 'frame')!.value as { height: number }).height;
  };
  const controls = () => view.root.find(node => isHost('HStack')(node) && !!modifiers(node)?.some(item =>
    item.name === 'accessibilityIdentifier' && item.value === 'chat-floating-controls'));
  const controlsHidden = () => controls().findAll(node => modifiers(node)?.some(item => item.name === 'disabled') ?? false)
    .map(node => modifiers(node).find(item => item.name === 'disabled')?.value);
  const measureFabs = (height: number) => act(() => {
    const measure = modifiers(controls()).find(item => item.name === 'onGeometryChange')!.value as (size: { height: number }) => void;
    measure({ height });
  });
  const sessionControls = () => view.root.find(isHost('WorkspaceMenu')).parent!;
  const scroll = (phase: ScrollPhase, remaining: number) => act(() => {
    const bridge = createViewModifierEventListener(modifiers(scrollView()));
    bridge.onGlobalEvent({ nativeEvent: { onScrollPhaseChange: { phase,
      geometry: { contentOffsetX: 0, contentOffsetY: 1800 - remaining, contentWidth: 390,
        contentHeight: 2500, containerWidth: 390, containerHeight: 700 },
    } } });
  });
  const geometry = (offset: number, contentHeight = 2500) => act(() => {
    const bridge = createViewModifierEventListener(modifiers(scrollView()));
    bridge.onGlobalEvent({ nativeEvent: { onScrollGeometryChange: { contentOffsetX: 0, contentOffsetY: offset,
      contentWidth: 390, contentHeight, containerWidth: 390, containerHeight: 700 },
    } });
  });
  const updateHistory = (olderHistory: Props['olderHistory'], messages = props.messages) => act(() => {
    view.update(<codeTaskLinks.CodeTaskLinkContext.Provider value={openTask}>
      <exports.ChatSurface {...props} olderHistory={olderHistory} messages={messages} />
    </codeTaskLinks.CodeTaskLinkContext.Provider>);
  });
  const updateRecovery = (historyRefresh: Props['historyRefresh'], messages = props.messages, viewScope = paging) => act(() => {
    view.update(<codeTaskLinks.CodeTaskLinkContext.Provider value={openTask}>
      <Surface {...props} historyRefresh={historyRefresh} messages={messages} paging={viewScope} />
    </codeTaskLinks.CodeTaskLinkContext.Provider>);
  });
  const press = (label: string) => act(() => view.root.findAll(isHost('Button'))
    .find(node => modifiers(node)?.some(item => item.name === 'accessibilityLabel' && item.value === label))!.props.onPress());
  const jumpButton = () => view.root.findAll(isHost('Button'))
    .find(node => node.findAll(isHost('Image')).some(image => image.props.systemName === 'arrow.down'));
  const flushFocus = () => act(() => {
    for (const [id, callback] of frames) { frames.delete(id); callback(); }
  });
  const setVoice = (open: boolean) => act(() => view.update(<codeTaskLinks.CodeTaskLinkContext.Provider value={openTask}>
    <exports.ChatSurface {...props} voice={{ ...voice, open }} />
  </codeTaskLinks.CodeTaskLinkContext.Provider>));
  const updateReply = (text: string, keyboard: boolean) => act(() => {
    keyboardUp = keyboard;
    view.update(<codeTaskLinks.CodeTaskLinkContext.Provider value={openTask}>
      <exports.ChatSurface {...props} messages={[...props.messages,
        { id: 'reply', role: 'lucid', state: 'streaming', text, requestId: 'run' }]} />
    </codeTaskLinks.CodeTaskLinkContext.Provider>);
  });
  return { view, modifiers, openTask, scrollView, transcript, draft, queue, hidden, controlsHidden, measureQueue, bottomReserve,
    scroll, geometry, updateHistory, updateRecovery, press, jumpButton, measureFabs, sessionControls, flushFocus, setVoice, updateReply, select, focus, closeVoice, unmount };
}

test('iPhone Code accepts the inset width before a hosted row can widen the chat during streaming', async t => {
  const f = await mount(t);
  const scroll = f.scrollView();
  const draft = f.draft();
  const controls = f.sessionControls();
  await f.scroll('interacting', 500);
  await f.scroll('idle', 500);
  for (const keyboard of [true, false]) {
    await f.updateReply(keyboard ? 'Checking' : 'Checking the layout', keyboard);
    assert.ok(f.transcript().findAll(isHost('RNHostView')).some(row => row.props.matchContents));
    // SwiftUI must accept the width *inside* the insets even when a hosted row reports
    // the whole scene width. A centered frame would still shift narrower rows to the left.
    const [frame, padding, targets] = f.modifiers(f.transcript());
    assert.deepEqual(frame, { name: 'frame', value: { minWidth: 0, maxWidth: Infinity, alignment: 'leading' } });
    assert.equal(padding.name, 'padding');
    assert.equal((padding.value as { horizontal: number }).horizontal, 16);
    assert.equal(targets.name, 'scrollTargetLayout');
    assert.equal(f.scrollView(), scroll);
    assert.equal(f.draft(), draft);
    assert.equal(f.draft().props.text, 'Keep this draft');
    assert.equal(f.sessionControls(), controls);
    assert.equal(f.queue().props.maxHeight, keyboard ? 100 : 180);
  }
});

test('linked report cards appear above the single live orb in selectable and ordinary iPhone Code', async t => {
  const messages: Props['messages'] = [
    { id: 'prompt', role: 'user', text: 'Inspect', requestId: 'run' },
    { id: 'reply', role: 'lucid', text: 'Working', state: 'streaming', requestId: 'run', transcriptAt: 5 },
    { id: 'report', role: 'lucid', text: 'Worker · Reply received\n\nChecked.', state: 'done', linkedAgentReply: true, transcriptAt: 20 },
  ];
  for (const nativeSelection of [true, false]) {
    const f = await mount(t, { nativeSelection, messages });
    const rows = f.transcript().findAll(node => ['MarkdownView', 'CodeAgentCard', 'ThinkingOrb'].includes(String(node.type)));
    assert.deepEqual(rows.map(row => String(row.type)), ['MarkdownView', 'CodeAgentCard', 'ThinkingOrb']);
    assert.equal(rows[0]?.props.content, 'Working');
    assert.match(rows[1]?.props.content.body, /Checked\.$/);
    await f.unmount();
  }
});

function testBackgroundWait(platform: 'iPhone' | 'Android') {
  const android = platform === 'Android';
  test(`${platform} Code draws a still orb only for the live background wait`, async t => {
    const label = 'The upload is still running.';
    const scheduledLabel = 'New messages run after it.';
    const run = { requestId: 'upload', prompt: 'Upload the release', terminated: false, frames: [
      { seq: 1, type: 'tool_call', phase: 'start', name: 'Bash' },
      { seq: 2, type: 'queue_state', state: 'running', backgroundWait: true, message: label },
    ] };
    const messages = workerRunMessages(run);
    const f = await mount(t, { android, messages, elapsedSeconds: 5 });
    const orbs = () => f.view.root.findAll(isHost('ThinkingOrb')).map(node => [node.props.state, node.props.paused]);
    const shows = (text: string) => f.view.root.findAll(node => isHost('Text')(node) && node.props.children === text).length > 0;
    assert.deepEqual(orbs(), [['searching', true]]);
    assert.ok(shows(label));
    if (android) assert.equal(f.view.root.findAll(isHost('Text'))
      .find(node => node.props.children === label)?.props.accessibilityLiveRegion, 'polite');
    assert.equal(shows('5s'), false);
    assert.equal(shows('Bash…'), false);

    const waiting = messages.at(-1)!;
    await f.updateRecovery(undefined, [...messages.slice(0, -1), { ...waiting, text: '', tools: [], jobWait: scheduledLabel }]);
    assert.deepEqual(orbs(), [['searching', true]]);
    assert.ok(shows(scheduledLabel));

    await f.updateRecovery(undefined, [...messages.slice(0, -1), { ...waiting, compacting: true }]);
    assert.ok(shows('Compacting context…'));
    assert.equal(shows(label), false);

    await f.updateRecovery(undefined, [...messages.slice(0, -1), { ...waiting, retrying: {
      attempt: 1, maxRetries: 3, retryInMs: 5000, kind: 'connection', provider: 'claude',
      at: Date.now(), seq: waiting.lastSeq,
    } }]);
    assert.equal(shows(label), false);
    assert.ok(f.view.root.findAll(node => isHost('Text')(node) && /retry/i.test(String(node.props.children))).length);

    await f.updateRecovery(undefined, [...messages.slice(0, -1), { ...waiting,
      approvals: [{ id: 'permission', requestId: run.requestId, toolName: 'Write' }],
    }]);
    assert.equal(shows(label), false);
    assert.ok(shows('Allow Write?'));

    const resumed = workerRunMessages({ ...run, frames: [...run.frames, { seq: 3, type: 'queue_state', state: 'running' }] });
    await f.updateRecovery(undefined, resumed);
    assert.deepEqual(orbs(), [['solving', false]]);
    assert.ok(shows('5s'));
    assert.equal(shows(label), false);

    const cached = messages.map(message => turnRecovery.restoreCachedTurn(message)!);
    await f.updateRecovery(undefined, cached);
    assert.equal(shows(label), false);
    assert.ok(orbs().every(([, paused]) => !paused));
    await f.updateRecovery(undefined, workerRunMessages(run, cached));
    assert.deepEqual(orbs(), [['searching', true]]);
    assert.ok(shows(label));

    const settled = workerRunMessages({ ...run, terminated: true, frames: [
      ...run.frames, { seq: 3, type: 'done', text: 'The upload finished.' },
    ] }, cached);
    const next = { id: 'next', requestId: 'next', role: 'lucid', state: 'streaming', text: 'Here is the summary.' } as const;
    await f.updateRecovery(undefined, [...settled, next]);
    assert.deepEqual(orbs(), [['shaping', false]]);
    assert.equal(shows(label), false);
    await f.updateRecovery(undefined, settled);
    assert.deepEqual(orbs(), []);

    await f.unmount();
    const reopened = await mount(t, { android, messages: settled });
    assert.equal(reopened.view.root.findAll(isHost('ThinkingOrb')).length, 0);
    await reopened.unmount();
    const reduced = await mount(t, { android, messages: [next], reducedMotion: true });
    assert.equal(reduced.view.root.find(isHost('ThinkingOrb')).props.paused, true);
  });
}

testBackgroundWait('iPhone');
testBackgroundWait('Android');

test('iPhone Code hides the generated prompt and shows the worker report and linked turn', async t => {
  const handoffId = '01900000-0000-7000-8000-000000000001';
  const message = `Another agent replied: "Worker", request ${handoffId}.`;
  const report = workerRunMessages({ requestId: 'report', prompt: '', terminated: true,
    linkedCompletion: { handoffId }, frames: [{ seq: 1, type: 'done', text: 'Worker · Reply received\n\nReady.' }],
  });
  for (const frame of ['queue_state', 'delta', 'done']) {
    const continuation = workerRunMessages({ requestId: 'continuation', prompt: message, terminated: frame === 'done',
      agentHandoff: { sender: 'Lucidity', message, continuationOf: handoffId },
      frames: [frame === 'queue_state' ? { seq: 1, type: frame, state: 'running' }
        : { seq: 1, type: frame, text: 'Reviewed and merged.' }],
    });
    const f = await mount(t, { messages: [...report, ...continuation,
      { id: 'ordinary', role: 'lucid', text: 'Ordinary reply.', state: 'done' },
    ] });
    assert.deepEqual(f.transcript().findAll(isHost('CodeAgentCard')).map(card => card.props.content), [
      { label: 'Worker · Reply received', body: 'Ready.' },
    ]);
    assert.equal(f.transcript().findAll(isHost('ThinkingOrb')).length, frame === 'done' ? 0 : 1);
    const bubbles = f.transcript().findAll(isHost('CodeAgentBubble'));
    assert.equal(bubbles.length, frame === 'queue_state' ? 0 : 1);
    if (bubbles[0]) assert.equal(bubbles[0].find(isHost('MarkdownView')).props.content, 'Reviewed and merged.');
    await f.unmount();
  }
});

test('iPhone Code restores the same draft when a scroll settles anywhere without focusing it', async t => {
  const f = await mount(t);
  const draft = f.draft();
  await f.scroll('tracking', 500);
  await f.scroll('animating', 500);
  assert.equal(f.hidden(), false, 'touch-down and programmatic scrolling leave the composer alone');
  await f.scroll('interacting', 10);
  assert.equal(f.hidden(), true, 'a drag from the bottom hides the composer immediately');
  assert.equal(f.draft(), draft, 'the composer stays mounted during the drag');
  await f.scroll('idle', 500);
  assert.equal(f.hidden(), false, 'the composer returns when the drag settles in history');
  assert.equal(f.view.root.findAll(isHost('Image')).some(node => node.props.systemName === 'pencil'), false);
  await f.flushFocus();
  assert.equal(f.focus.mock.callCount(), 0, 'settling in history does not open the keyboard');
  assert.equal(f.draft(), draft);
  assert.equal(f.draft().props.text, 'Keep this draft');
  await f.scroll('interacting', 500);
  assert.equal(f.hidden(), true);
  await f.scroll('idle', 10);
  assert.equal(f.hidden(), false, 'settling at the newest message restores the composer');
});

test('automatic following leaves the legacy iPhone Code composer visible', async t => {
  const f = await mount(t, { nativeSelection: false });
  const draft = f.draft();
  await f.scroll('animating', 300);
  assert.equal(f.hidden(), false);
  assert.equal(f.draft(), draft);
  assert.equal(f.hidden(f.queue()), false);
});

test('compact iPhone Code stacks the workspace switcher above session actions and reserves the measured height', async t => {
  for (const keyboardUp of [false, true]) {
    const f = await mount(t, { keyboardUp });
    const stack = f.sessionControls();
    assert.equal(stack.type, 'VStack');
    assert.equal(stack.props.spacing, 12);
    assert.deepEqual(stack.children.map(child => typeof child === 'string' ? child : child.type), ['WorkspaceMenu', 'SessionActionsMenu']);
    const shownComposer = f.draft();
    await f.measureQueue(60);
    const withOneFabHeight = f.bottomReserve();
    await f.measureFabs(48 * 2 + stack.props.spacing);
    const withBothMenus = f.bottomReserve();
    assert.equal(withBothMenus - withOneFabHeight, 48 + stack.props.spacing);

    await f.scroll('interacting', 500);
    assert.equal(f.jumpButton(), undefined, 'the hidden arrow has no mounted control');
    assert.equal(f.bottomReserve(), withBothMenus);
    await f.scroll('idle', 500);
    assert.equal(f.jumpButton(), undefined);
    assert.equal(f.sessionControls(), stack);
    assert.equal(f.bottomReserve(), withBothMenus);
    assert.equal(f.draft(), shownComposer);
    assert.equal(f.hidden(), false);
    assert.equal(f.hidden(f.queue()), false);
    await f.unmount();
  }
});

test('iPad Code keeps its existing menu arrangements and jump-to-newest control', async t => {
  for (const wide of [false, true]) {
    const f = await mount(t, { isPad: true, wide });
    assert.equal(f.sessionControls().type, 'HStack');
    await f.scroll('interacting', 500);
    await f.scroll('idle', 500);
    assert.equal(f.sessionControls().type, wide ? 'HStack' : 'VStack');
    const jump = f.jumpButton();
    assert.ok(jump);
    await act(() => jump.props.onPress());
    await f.flushFocus();
    assert.equal(f.focus.mock.callCount(), 0, 'jumping does not open the keyboard');
    await f.unmount();
  }
});

test('the queue, floating controls, and running Stop hide during a drag and return at rest', async t => {
  const f = await mount(t, { keyboardUp: true });
  const queue = f.queue();
  await act(() => queue.props.toggle());
  await f.measureQueue(60);
  const reserve = f.bottomReserve();
  assert.equal(queue.props.open, false);
  assert.equal(queue.props.maxHeight, 100);
  assert.deepEqual(f.controlsHidden(), [false, false]);
  await f.scroll('tracking', 0);
  assert.equal(f.hidden(queue), false, 'touching selectable text does not hide the queue');
  assert.equal(tabBarHiddenDuringScroll(useTabBarStore.getState(), true), false);
  await f.scroll('interacting', 0);
  await f.measureQueue(0);
  assert.equal(f.hidden(queue), true);
  assert.equal(f.bottomReserve(), reserve, 'hiding the queue does not shift the transcript');
  assert.deepEqual(f.controlsHidden(), [true, true]);
  assert.equal(tabBarHiddenDuringScroll(useTabBarStore.getState(), true), true);
  await f.scroll('decelerating', 500);
  assert.equal(f.hidden(queue), true);
  await f.scroll('idle', 500);
  assert.equal(f.hidden(), false);
  assert.equal(f.hidden(queue), false);
  assert.deepEqual(f.controlsHidden(), [false, false]);
  assert.equal(tabBarHiddenDuringScroll(useTabBarStore.getState(), true), false);
  assert.equal(f.queue(), queue, 'the expanded or collapsed queue stays mounted');
  assert.equal(queue.props.open, false);
  await act(() => queue.props.onEdit());
  assert.equal(f.hidden(), false);
  await f.flushFocus();
  assert.deepEqual(f.focus.mock.calls[0].arguments, [{ atEnd: true }]);
  await f.scroll('interacting', 500);
  await f.unmount();
  assert.equal(useTabBarStore.getState().hideWhileStopping, false);
  assert.equal(useTabBarStore.getState().hidden, false);
});

test('legacy compact Stop stays pinned and wide layouts keep their controls', async t => {
  const legacy = await mount(t, { nativeSelection: false });
  await legacy.scroll('interacting', 0);
  assert.equal(legacy.hidden(), false);
  assert.equal(tabBarHiddenDuringScroll(useTabBarStore.getState(), true), false);
  assert.equal(tabBarHiddenDuringScroll(useTabBarStore.getState(), false), true);
  await legacy.scroll('decelerating', 500);
  await legacy.scroll('idle', 500);
  assert.equal(legacy.hidden(legacy.queue()), true, 'legacy queue follows the composer');
  await legacy.unmount();

  const wide = await mount(t, { nativeSelection: false, wide: true });
  await wide.scroll('interacting', 500);
  assert.equal(wide.hidden(), false);
  assert.equal(wide.hidden(wide.queue()), false);
  assert.deepEqual(wide.controlsHidden(), [false, false]);
  assert.equal(tabBarHiddenDuringScroll(useTabBarStore.getState(), true), false);
});

test('selected Reply reveals the draft and voice does not modify the transcript gesture host', async t => {
  const f = await mount(t);
  const modifiers = f.modifiers(f.transcript()).map(item => item.name);
  assert.ok(!modifiers.includes('onTapGesture'));
  const attachment = f.view.root.find(isHost('ChatAttachments'));
  const reference = f.view.root.find(isHost('SentCodeReplyReference'));
  assert.equal(f.view.root.find(isHost('Selection')).props.fitUserMessageWidth, true);
  const actions = f.view.root.find(node => isHost('Rectangle')(node) && f.modifiers(node).some(modifier =>
    modifier.name === 'accessibilityLabel' && modifier.value === 'Message actions'));
  assert.deepEqual(f.modifiers(actions).find(modifier => modifier.name === 'frame')?.value, { maxWidth: Infinity, height: 12 });
  const reply = () => act(() => f.view.root.find(isHost('Selection')).props.onReply('One paragraph\n\nTwo'));
  await f.scroll('interacting', 500);
  await reply();
  assert.equal(f.hidden(), true, 'the explicit reply waits for the drag to end');
  assert.deepEqual(f.select.mock.calls[0].arguments.slice(1), ['original', 'One paragraph\n\nTwo']);
  await f.flushFocus();
  assert.equal(f.focus.mock.callCount(), 0);
  await f.scroll('idle', 500);
  assert.equal(f.hidden(), false);
  await f.flushFocus();
  assert.equal(f.focus.mock.callCount(), 1);

  await f.setVoice(true);
  await f.scroll('interacting', 500);
  assert.equal(f.hidden(), false);
  assert.ok(f.view.root.findAll(isHost('Image')).some(node => node.props.systemName === 'speaker.slash.fill'));
  assert.equal(f.jumpButton(), undefined);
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

test('both iPhone Code renderers receive task links on the existing transcript', async t => {
  const url = 'lucidity://task/019dd044-9b22-7040-a7df-11c932265af4';
  for (const nativeSelection of [true, false]) {
    const f = await mount(t, { nativeSelection });
    const modifier = f.scrollView().props.modifiers.find((m: { $type: string }) => m.$type === 'lucidityCodeTaskLinks');
    assert.equal(modifier.pattern, codeTaskLinks.codeTaskLink.source);
    modifier.eventListener({ url });
    assert.deepEqual(f.openTask.mock.calls.map(call => call.arguments), [[url]]);
    await f.unmount();
  }
});

test('Android Code catches task links even in cached Markdown and leaves other links to the system', async () => {
  const opened: string[] = [];
  const external: string[] = [];
  const modules: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': jsx,
    'react-native': { View: 'View', Text: 'Text', Linking: { openURL: (url: string) => external.push(url) },
      StyleSheet: { create: (styles: unknown) => styles } },
    'expo-constants': { default: {} }, 'markdown-it': { default: MarkdownIt },
    '@/lib/recallSources': { recallMarkdown: (text: string) => text },
    '@/lib/codeTaskLinks': codeTaskLinks,
    '@/lib/theme': { COLORS: { dark: {} } }, '@/lib/androidTheme': { ANDROID_ACCENT: {} },
    '@/lib/codeReferences': codeReferences,
  };
  const renderer = {} as typeof import('../components/native/MarkdownView.android');
  new Function('exports', 'require', compile('../components/native/MarkdownView.android.tsx'))(
    renderer, (name: string) => modules[name] ?? {},
  );
  const task = 'https://lucidity.build/task/019dd044-9b22-7040-a7df-11c932265af4';
  const content = `[**Launch**](${task}) [\`checklist\`](${task}) [details](https://example.test)`;
  const open = (url: string) => { if (!codeTaskLinks.codeTaskLink.test(url)) return false; opened.push(url); return true; };
  const render = (enabled: boolean) => <codeTaskLinks.CodeTaskLinkContext.Provider value={enabled ? open : null}>
    <renderer.MarkdownView dark content={content} />
  </codeTaskLinks.CodeTaskLinkContext.Provider>;
  let view!: ReactTestRenderer;
  await act(() => { view = create(render(false)); });
  const tapLinks = () => view.root.findAll(isHost('Text')).forEach(node => node.props.onPress?.());
  tapLinks();
  assert.deepEqual(external, [task, task, 'https://example.test']);
  external.length = 0;
  await act(() => view.update(render(true)));
  tapLinks();
  assert.deepEqual(opened, [task, task]);
  assert.deepEqual(external, ['https://example.test']);
  await act(() => view.unmount());
});

test('the Code transcript requests one page near its oldest row and keeps the existing bubble mounted', async t => {
  const messages: Props['messages'] = [{ id: 'newest', role: 'user', text: 'Newest message' }];
  const f = await mount(t, { messages });
  const load = t.mock.fn();
  const history: NonNullable<Props['olderHistory']> = { scope: 'fixture', status: 'ready', load };
  await f.updateHistory(history);
  await f.geometry(0);
  await f.geometry(1800);
  assert.equal(load.mock.calls.length, 0);

  await f.scroll('interacting', 1450);
  await f.geometry(200);
  await f.geometry(100);
  assert.equal(load.mock.calls.length, 1);
  const newest = f.transcript().findAll(isHost('Selection'))[0];
  assert.ok(newest);
  await f.updateHistory({ ...history, status: 'error' });
  const retry = f.scrollView().find(node => isHost('Button')(node) && node.props.label === 'Retry earlier messages');
  await act(() => retry.props.onPress());
  assert.equal(load.mock.calls.length, 2);

  await f.updateHistory({ ...history, status: 'end' }, [{ id: 'older', role: 'user', text: 'Older message' }, ...messages]);
  assert.deepEqual(f.transcript().findAll(isHost('Selection')).slice(-1), [newest]);
  assert.equal(f.draft().props.text, 'Keep this draft');
});

for (const android of [false, true]) {
  test(`${android ? 'Android' : 'iOS'} Code shows one recovery row for interrupted history and keeps the draft`, async t => {
    const messages: Props['messages'] = [
      { id: 'question', role: 'user', text: 'Check the workbook' },
      { id: 'old', requestId: 'old', role: 'lucid', text: 'Saved partial', state: 'interrupted', startedAt: 1_000 },
      { id: 'handoff', requestId: 'handoff', role: 'lucid', text: 'Linked continuation', linkedAgentReply: true, state: 'done' },
      { id: 'new', requestId: 'new', role: 'lucid', text: 'Newer reply', state: 'done' },
      { id: 'missing', requestId: 'missing', role: 'lucid', text: '', state: 'incomplete' },
      { id: 'failed', role: 'lucid', text: '', state: 'error', note: 'Provider failed.' },
    ];
    const f = await mount(t, { android, nativeSelection: false, messages });
    const draft = f.draft();
    const textCount = (value: string) => f.view.root.findAll(node => isHost('Text')(node) && node.props.children === value).length;
    const retry = t.mock.fn();
    const refresh = { scope: 'synthetic', available: true, loading: false, retry };
    assert.equal(textCount('Incomplete reply'), 2);
    assert.equal(f.view.root.findAll(isHost('ActivityIndicator')).length, 0);
    await f.updateRecovery({ ...refresh, loading: true });
    assert.equal(textCount('Fetching messages…'), 1);
    assert.equal(f.view.root.findAll(isHost('ActivityIndicator')).length, 1);
    assert.equal(textCount('Incomplete reply'), 2);
    assert.ok(JSON.stringify(f.view.toJSON()).includes('Saved partial'));
    assert.ok(JSON.stringify(f.view.toJSON()).includes('Linked continuation'));
    assert.ok(JSON.stringify(f.view.toJSON()).includes('Newer reply'));
    await f.updateRecovery(refresh);
    const button = f.view.root.findByProps({ accessibilityLabel: 'Retry message recovery' });
    await act(() => button.props.onPress());
    assert.equal(retry.mock.callCount(), 1);
    await f.updateRecovery(refresh, messages.map(m => turnRecovery.isIncompleteReply(m)
      ? { ...m, state: 'done', text: `Recovered ${m.id}` } : m));
    assert.equal(textCount('Fetching messages…'), 0);
    assert.equal(textCount('Some replies are incomplete.'), 0);
    assert.ok(JSON.stringify(f.view.toJSON()).includes('Recovered old'));
    assert.ok(JSON.stringify(f.view.toJSON()).includes('Provider failed.'));
    assert.equal(f.draft(), draft);
  });
}

for (const android of [false, true]) {
  test(`${android ? 'Android worker' : 'iOS Main'} recovery reads an older page only on demand and retries its cursor`, async t => {
    const pages = new HistoryPages();
    const paging = { pages, scope: android ? 'account/mac/repo/worker' : 'account/mac/repo', revision: '0' };
    const request = (i: number) => `01900000-${i.toString(16).padStart(4, '0')}-7000-8000-000000000001`;
    const old = { requestId: request(1), prompt: 'Old request', terminated: false,
      frames: [{ seq: 1, type: 'delta', text: 'Saved partial' }] };
    const runs = Array.from({ length: 10 }, (_, i) => ({ requestId: request(i + 2), prompt: `Request ${i + 2}`,
      terminated: true, frames: [{ seq: 1, type: 'done', text: `Reply ${i + 2}` }] }));
    const checkout = android ? undefined : { repoId: 'repo', conversationId: 'main', revision: '0' };
    const merge = (snapshot: WorkspaceSnapshot, cached: Props['messages']) => android
      ? workerHistory(snapshot, cached, 'mac')
      : checkoutMessages(snapshot, cached, { computerId: 'mac', revision: '0' }, 'mac');
    let cached = merge({ workers: [], checkout, runs: [old] }, []).map(row =>
      turnRecovery.restoreCachedTurn(row, chatTranscript.requestTime(old.requestId)! + 48 * 60 * 60_000)!);
    assert.equal(cached.find(turnRecovery.isIncompleteReply)?.state, 'incomplete');
    const head = { workers: [], checkout, runs, nextBefore: request(2) };
    const recovered = { workers: [], checkout, runs: [{ ...old, terminated: true,
      frames: [...old.frames, { seq: 2, type: 'done', text: 'Recovered reply' }] }] };
    const calls: string[] = [];
    const gates: { resolve: (snapshot: WorkspaceSnapshot) => void; reject: (error: Error) => void }[] = [];
    const publishHead = () => pages.update(paging.scope, head, command => {
      assert.equal(command.before, request(2));
      assert.equal(command.workerId, android ? 'worker' : undefined);
      calls.push(command.before!);
      return new Promise((resolve, reject) => gates.push({ resolve, reject }));
    }, { action: 'history', repoId: 'repo', ...(android ? { workerId: 'worker' } : { checkout: true }) },
    snapshot => { cached = merge(snapshot, cached); }, () => true);
    publishHead();
    const f = await mount(t, { android, nativeSelection: false, messages: cached, paging });
    const draft = f.draft();
    const retry = t.mock.fn();
    const refresh = { scope: paging.scope, available: true, loading: true, retry };
    await act(publishHead);
    await f.updateRecovery(refresh, cached);
    const button = (label: string) => f.view.root.findByProps({ accessibilityLabel: label });
    const text = (value: string) => f.view.root.findAll(node => isHost('Text')(node) && node.props.children === value).length;
    assert.deepEqual(calls, []);
    const tap = button('Check earlier replies').props.onPress;
    await act(async () => { tap(); tap(); });
    assert.deepEqual(calls, [request(2)]);
    assert.equal(button('Check earlier replies').props.disabled, true);
    assert.equal(text('Checking earlier replies…'), 1);
    assert.equal(text('Fetching messages…'), 0);
    await act(async () => gates[0]!.reject(new Error('Disconnected')));
    assert.equal(text('Couldn’t check earlier replies.'), 1);
    assert.ok(JSON.stringify(f.view.toJSON()).includes('Saved partial'));
    await act(async () => button('Retry earlier replies').props.onPress());
    assert.deepEqual(calls, [request(2), request(2)]);
    await f.updateRecovery({ ...refresh, scope: 'other', loading: false }, [], { ...paging, scope: 'other' });
    await act(async () => gates[1]!.resolve(recovered));
    assert.equal(cached.some(turnRecovery.isIncompleteReply), true, 'a late page cannot write across a view switch');
    await f.updateRecovery({ ...refresh, loading: false }, cached);
    await act(async () => button('Check earlier replies').props.onPress());
    assert.deepEqual(calls, [request(2), request(2), request(2)]);
    await act(async () => gates[2]!.resolve(recovered));
    await f.updateRecovery({ ...refresh, loading: false }, cached);
    assert.ok(cached.some(row => row.text === 'Recovered reply' && row.state === 'done'));
    assert.equal(text('Checking earlier replies…'), 0);
    assert.equal(retry.mock.callCount(), 0, 'older recovery never repeats the head or resends a turn');
    assert.equal(f.draft(), draft);
  });
}

test('the reconnect gap is actionable between cached and verified rows', async t => {
  const messages: Props['messages'] = [
    { id: 'cached', role: 'user', text: 'Cached message', requestId: '39', replySourceId: '39:user' },
    { id: 'newest', role: 'user', text: 'Newest message', requestId: '45', replySourceId: '45:user' },
  ];
  const f = await mount(t, { messages });
  const load = t.mock.fn();
  const boundary = { before: '45', connected: new Set(['45']), following: new Set(['45']) };
  const history: NonNullable<Props['olderHistory']> = { scope: 'fixture', status: 'ready', boundary, load };
  await f.updateHistory(history);
  await f.geometry(1800);
  await f.scroll('interacting', 1450);
  await f.geometry(30);
  assert.equal(load.mock.calls.length, 0, 'the unrelated top does not fetch');
  const visible = () => f.transcript().findAll(node => isHost('Selection')(node) ||
    (isHost('Button')(node) && typeof node.props.label === 'string' && node.props.label.includes('missing messages')));
  const [cached, repair, newest] = visible();
  assert.equal(repair?.props.label, 'Load missing messages');
  await act(() => repair?.props.onPress());
  await f.updateHistory({ ...history, status: 'loading' });
  assert.equal(visible()[1]?.props.label, 'Loading missing messages…');
  await f.updateHistory({ ...history, status: 'error' });
  assert.equal(visible()[1]?.props.label, 'Retry missing messages');
  await act(() => visible()[1]?.props.onPress());
  assert.equal(load.mock.calls.length, 2);
  await f.updateHistory({ ...history, status: 'end', boundary: undefined });
  assert.deepEqual(visible(), [cached, newest]);
  assert.equal(f.draft().props.text, 'Keep this draft');
});

test('newer rows keep the rendered head while reading a full Code window', async t => {
  const messages: Props['messages'] = Array.from({ length: 45 }, (_, index) => ({
    id: `message-${index}`, role: 'user', text: `Message ${index}`,
  }));
  const f = await mount(t, { messages });
  const hasRow = (id: string) => f.transcript().findAll(node =>
    isHost('VStack')(node) && f.modifiers(node)?.some(modifier => modifier.name === 'id' && modifier.value === id)
  ).length === 1;
  assert.equal(hasRow('message-4'), false);
  assert.equal(hasRow('message-5'), true);
  await f.scroll('interacting', 800);
  await f.scroll('idle', 800);
  await f.updateHistory(undefined, [...messages, { id: 'newer', role: 'user', text: 'Newer' }]);
  assert.equal(hasRow('message-5'), true);
  assert.equal(hasRow('newer'), true);
  const jump = f.jumpButton();
  assert.ok(jump, 'incoming content offers a jump on compact iPhone');
  await act(() => jump.props.onPress());
  await f.flushFocus();
  assert.equal(f.jumpButton(), undefined);
  assert.equal(f.focus.mock.callCount(), 0);
});
