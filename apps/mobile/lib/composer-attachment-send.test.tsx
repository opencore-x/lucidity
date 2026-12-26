import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { URL } from 'node:url';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { uuidv7 } from 'uuidv7';
import { transferFiles } from './fileUpload';
import { DraftUploads } from './draftUploads';
import type { ComposerImage } from './imageAttachments';
import type { ComputerDraft } from './computerDraftStorage';
import type { LucidComposerHandle } from '../components/native/LucidComposer';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const compile = (path: string) => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;
const sources = {
  ios: compile('../components/native/LucidComposer.tsx'),
  android: compile('../components/native/LucidComposer.android.tsx'),
  sendButton: compile('../components/native/CodeSendButton.tsx'),
  submission: compile('../hooks/useComposerSubmission.ts'),
  upload: compile('../hooks/useVideoAttachment.ts'),
  preupload: compile('./imagePreupload.ts'),
};
const noop = () => {};
const image: ComposerImage = { uri: 'file://fixture-photo.jpg', mediaType: 'image/jpeg', dataBase64: 'aGVsbG8=' };
const document: ComposerImage = {
  uri: 'file://fixture-document.pdf', mediaType: 'image/jpeg', dataBase64: '',
  file: { name: 'fixture-document.pdf', mediaType: 'application/pdf', dataBase64: '' },
  upload: { fileId: uuidv7(), computerId: 'fixture-computer', uri: 'file://fixture-document.pdf',
    name: 'fixture-document.pdf', mediaType: 'application/pdf', size: 5, md5: 'a'.repeat(32) },
};
function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function pressClock() {
  type Animation = { value: number; duration: number; finish?: (finished: boolean) => void };
  let now = 0;
  const pending = new Map<object, { at: number; step: () => void }>();
  const useSharedValue = (initial: unknown) => React.useState(() => {
    let value = initial;
    const shared = {
      get: () => value,
      set: (next: unknown) => {
        pending.delete(shared);
        if (typeof next === 'object' && next && 'duration' in next) {
          const animation = next as Animation;
          pending.set(shared, { at: now + animation.duration, step: () => {
            value = animation.value;
            animation.finish?.(true);
          } });
        } else value = next;
      },
    };
    return shared;
  })[0];
  return {
    advance: (ms: number) => {
      const until = now + ms;
      for (;;) {
        const next = [...pending].sort(([, left], [, right]) => left.at - right.at)[0];
        if (!next || next[1].at > until) break;
        const [shared, { at, step }] = next;
        now = at;
        pending.delete(shared);
        step();
      }
      now = until;
    },
    reanimated: {
      default: { View: 'View', createAnimatedComponent: (name: string) => name },
      cancelAnimation: (shared: object) => pending.delete(shared),
      useAnimatedProps: noop, useAnimatedStyle: noop, useReducedMotion: () => false, useSharedValue,
      Easing: { linear: (value: number) => value }, ReduceMotion: { Never: 'never' },
      withTiming: (value: number, { duration }: { duration: number }, finish?: Animation['finish']): Animation =>
        ({ value, duration, finish }),
    },
  };
}

async function fixture(t: TestContext, platform: 'ios' | 'android', key: string, caption: string,
  fromPicker = false, attachment = image, withTouch = false) {
  let account = 'fixture-account', computer = 'fixture-computer', scope = 'revision-1', connection = 'online';
  let sessionId: string | undefined;
  let turnId: string | undefined;
  let steer: ((text: string, expectedTurnId?: string) => Promise<void>) | undefined;
  let transfer = deferred();
  const takeover = deferred();
  let takeoverSignal: AbortSignal | undefined;
  let persist: () => Promise<void | false> = async () => {};
  const calls: string[] = [];
  const sent: { text: string; images?: ComposerImage[]; later?: string }[] = [];
  const feedback: string[] = [];
  const clock = pressClock();
  const drafts: Record<string, ComputerDraft> = { [key]: { text: caption, images: fromPicker ? [] : [attachment] } };
  const available = () => ({ canSend: connection === 'online', state: connection, title: 'Offline', detail: 'Fixture' });
  const client = { availability: available, snapshot: () => ({}), activity: noop,
    async useHereForSend(signal: AbortSignal) {
      takeoverSignal = signal;
      await takeover.promise;
      connection = 'online';
    },
    async uploadFile(command: { action: string; fileId: string }) {
      calls.push(command.action);
      if (command.action === 'start') await transfer.promise;
      return { fileId: command.fileId, offset: command.action === 'start' ? 0 : 5, ready: command.action === 'finish' };
    },
  };
  const computerState = () => ({ account, presence: { computer: { id: computer } } });
  const draftState = () => ({ account, hydrated: true, drafts, put(id: string, value: ComputerDraft) { drafts[id] = value; } });
  const hosts = new Proxy({}, { get: (_, name) => String(name) });
  const reactNative = new Proxy({
    AppState: { addEventListener: () => ({ remove: noop }) },
    StyleSheet: { create: (value: unknown) => value },
    useWindowDimensions: () => ({ width: 390, fontScale: 1 }),
    Alert: { alert: (_: string, message: string) => assert.fail(message) },
  }, { get: (target, name) => Reflect.get(target, name) ?? String(name) });
  const modules: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': jsx, 'react-native': reactNative, uuidv7: { uuidv7 },
    '@expo/ui/swift-ui': new Proxy({ useNativeState: (initial: string) => React.useMemo(() => {
      let text = initial;
      return { set: (value: string) => { text = value; }, get: () => text };
    }, [initial]) }, { get: (target, name) => Reflect.get(target, name) ?? String(name) }),
    '@expo/ui/community/menu': hosts,
    '@/lib/ui/modifiers': new Proxy({ shapes: { rectangle: noop, capsule: noop, roundedRectangle: noop } }, {
      get: (target, name) => Reflect.get(target, name) ?? ((value: unknown) => ({ name, value })),
    }),
    'expo-image-picker': { VideoExportPreset: { Passthrough: 0 }, launchImageLibraryAsync: async () =>
      ({ canceled: false, assets: [{ uri: image.uri, mimeType: 'image/jpeg' }] }) },
    'expo-file-system/legacy': { EncodingType: { Base64: 'base64' },
      getInfoAsync: async () => ({ exists: true, size: 5, md5: 'a'.repeat(32) }), readAsStringAsync: async () => image.dataBase64 },
    './fileUpload': { transferFiles },
    '@/lib/draftUploads': { DraftUploads },
    '@/lib/outboxTransfer': {
      async transferAttachment(_client: unknown, _attachment: unknown, _computer: string, assertActive: () => void) {
        calls.push('document');
        await transfer.promise;
        assertActive();
      },
    },
    '@/lib/attachmentPayload': { attachmentKind: () => 'image' },
    '@/lib/outbox': { OutboxRejected: class extends Error {} },
    '@/lib/imageAttachments': { MAX_IMAGES: 6, prepareImage: async () => image, hasClipboardImage: async () => false, watchClipboardImage: () => noop },
    '@/lib/roomClient': { getSharedRoomClient: () => client },
    '@/stores/computerStore': { useComputerAvailability: available,
      useComputerStore: Object.assign((fn: (v: unknown) => unknown) => fn(computerState()), { getState: computerState }) },
    '@/stores/computerDraftStore': { useComputerDraftStore: Object.assign((fn: (v: unknown) => unknown) => fn(draftState()), { getState: draftState }) },
    '@/hooks/useOutbox': { queuesFor: () => connection === 'offline' },
    '@/lib/perfMeter': { noteKeystroke: noop, perf: { time: (_: string, fn: () => void) => fn() } },
    '@/hooks/useNativeTextChange': { useNativeTextChange: noop },
    '@/hooks/useAgentCommands': { useAgentCommands: () => ({ commands: [] }) },
    '@/hooks/useAgentModels': { useAgentModels: () => ({ models: [] }) },
    '@/lib/agentModels': { agentModelLabel: () => 'Fixture model', composerModelPreferences: () => ({ effort: 'auto' }) },
    '@/lib/agentCommands': { agentCommandHints: noop, commandDraftProblem: noop },
    '@/hooks/useWorkspaceModelSettings': { useWorkspaceModelSettings: () => ({}) },
    '@/hooks/useColorScheme': { useColorScheme: () => ({ colorScheme: 'dark' }) },
    '@/stores/daemonConfigStore': { useDaemonConfigStore: noop },
    '@/stores/envStore': { useEnvStore: () => noop },
    '@/stores/modelSheetStore': { useModelSheetStore: () => noop },
    '@/lib/providerHandoff': { otherProvider: () => 'codex', PROVIDER_NAMES: {} },
    '@/lib/theme': { COLORS: { dark: { foreground: '#fff' } } },
    '@/lib/androidTheme': { ANDROID_ACCENT: { dark: '#0a84ff' }, SURFACES: { dark: {} } },
    '@/lib/icons/sfToLucide': hosts, '@/lib/shellCommands': { shellDraftCommand: noop },
    '../../modules/composer-keyboard': {
      composerKeyboard: (_: unknown, sendOrSteer: () => void) => ({ name: 'composerKeyboard', sendOrSteer }),
    },
    'expo-router': { useRouter: () => ({}) },
    '@lucidity/shared': { parseAgentCommand: noop },
    'react-native-svg': { default: 'Svg', Circle: 'Circle', Path: 'Path' },
    './CodeSendButton': { CodeSendButton: ({ label, ...props }: { label: string }) =>
      React.createElement('CodeSendButton', { ...props, accessibilityLabel: label }) },
    './CommandHints': hosts, './ComposerPanel': hosts, './ComposerCard': hosts, './FileAttachment': hosts,
  };
  modules['./roomClient'] = modules['@/lib/roomClient'];
  function load<T>(source: string): T {
    const exports = {} as T;
    new Function('exports', 'require', source)(exports, (name: string) => modules[name] ?? {});
    return exports;
  }
  modules['@/lib/imagePreupload'] = load(sources.preupload);
  modules['@/hooks/useVideoAttachment'] = load(sources.upload);
  modules['@/hooks/useComposerSubmission'] = load(sources.submission);
  if (withTouch) {
    modules['react-native-gesture-handler'] = {
      GestureDetector: 'GestureDetector',
      Gesture: { LongPress: () => {
        const gesture = {
          begin: noop, finalize: (_: unknown, _success: boolean) => {},
          enabled: () => gesture, minDuration: () => gesture, maxDistance: () => gesture,
          shouldCancelWhenOutside: () => gesture,
          onStart: (begin: () => void) => { gesture.begin = begin; return gesture; },
          onFinalize: (finalize: (_: unknown, success: boolean) => void) => { gesture.finalize = finalize; return gesture; },
        };
        return gesture;
      } },
    };
    modules['react-native-reanimated'] = clock.reanimated;
    modules['react-native-worklets'] = { scheduleOnRN: (run: (...args: unknown[]) => void, ...args: unknown[]) => run(...args) };
    modules['expo-haptics'] = {
      ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
      impactAsync: async (style: string) => { feedback.push(style); },
    };
    modules['./CodeSendButton'] = load(sources.sendButton);
  }
  const { LucidComposer } = load<typeof import('../components/native/LucidComposer')>(sources[platform]);
  const ref = React.createRef<LucidComposerHandle>();
  const onSubmit = (text: string, images?: ComposerImage[], later?: string) => {
    sent.push({ text, images, later });
    return persist();
  };
  const render = () => <LucidComposer ref={ref} draftKey={key} draftScope={scope} commandSessionId={sessionId} placeholder="Ask"
    feature={key === 'chat' ? 'ask' : 'code'} role={key === 'chat' ? 'chat' : 'code'}
    steerTurnId={turnId} onSteer={steer} onSubmit={onSubmit} />;
  let view!: ReactTestRenderer;
  await act(async () => { view = create(render()); });
  t.after(() => act(() => view.unmount()));
  const buttons = (label: string) => view.root.findAll(node => typeof node.type === 'string' &&
    node.props.onPress && (node.props.accessibilityLabel === label || node.props.label === label ||
      node.props.modifiers?.some?.((modifier: { name: string; value: unknown }) =>
        modifier.name === 'accessibilityLabel' && modifier.value === label)));
  const press = (label = 'Send message', times = 1) => act(async () => {
    const [button] = buttons(label);
    assert.ok(button, label);
    for (let i = 0; i < times; i++) void button.props.onPress();
  });
  const sendGesture = () => view.root.find(node => String(node.type) === 'GestureDetector').props.gesture;
  return {
    sent, calls, draft: () => drafts[key], press, buttons,
    feedback,
    touchDown: () => act(async () => { sendGesture().begin(); }),
    advanceTouch: (ms: number) => act(async () => { clock.advance(ms); }),
    touchUp: (inside = true) => act(async () => { sendGesture().finalize({}, inside); }),
    keyboardSteer: () => act(async () => {
      const field = view.root.find(node => String(node.type) === 'TextField' &&
        node.props.modifiers?.some((modifier: { name: string }) => modifier.name === 'composerKeyboard'));
      field.props.modifiers.find((modifier: { name: string }) => modifier.name === 'composerKeyboard').sendOrSteer();
    }),
    steer: (expectedTurnId?: string) => act(async () => {
      const [button] = buttons('Send message');
      assert.ok(button);
      void button.props.onSteer(expectedTurnId);
    }),
    turn: (id?: string, run?: typeof steer) => act(async () => {
      turnId = id;
      steer = run;
      view.update(render());
    }),
    notice: (text: string) => view.root.findAll(node => node.props.children === text).length > 0,
    release: () => act(async () => transfer.resolve()),
    failUpload: () => act(async () => transfer.reject(new Error('Upload interrupted'))),
    retryTransfer: () => { transfer = deferred(); },
    takeoverSignal: () => takeoverSignal,
    finishTakeover: () => act(async () => takeover.resolve()),
    persist: (fn: typeof persist) => { persist = fn; },
    edit: (value: string) => act(async () => ref.current?.setText(value, { focus: false })),
    context: (change: { scope?: string; sessionId?: string; computer?: string; account?: string; connection?: string }) => act(async () => {
      scope = change.scope ?? scope;
      sessionId = change.sessionId ?? sessionId;
      computer = change.computer ?? computer;
      account = change.account ?? account;
      connection = change.connection ?? connection;
      view.update(render());
    }),
    pick: () => platform === 'ios' ? press('Gallery') : act(async () => {
      const menu = view.root.find(node => String(node.type) === 'MenuView' &&
        node.props.actions.some((action: { id: string }) => action.id === 'library'));
      menu.props.onPressAction({ nativeEvent: { event: 'library' } });
    }),
  };
}

for (const platform of ['ios', 'android'] as const) {
  test(`${platform}: the first tap after picking registers while transfer is held and submits once`, async t => {
    const caption = platform === 'ios' ? '' : 'Keep this caption';
    const f = await fixture(t, platform, platform === 'ios' ? 'code:example' : 'worker:example', caption, true);
    await f.pick();
    assert.deepEqual(f.calls, ['start']);
    await f.press();
    assert.equal(f.buttons('Sending message').length, 1);
    assert.equal(f.sent.length, 0);
    await f.press('Sending message', 2);
    await f.release();
    assert.deepEqual(f.calls, ['start', 'chunk', 'finish']);
    assert.equal(f.sent.length, 1);
    assert.equal(f.sent[0]?.text, caption);
    assert.ok(f.sent[0]?.images?.[0]?.imageUpload?.fileId);
    assert.deepEqual(f.draft(), { text: '' });
    assert.equal(f.buttons('Sending message').length, 0);
  });
}

test('Ask sends a ready photo directly and text-only needs no attachment transfer', async t => {
  const f = await fixture(t, 'ios', 'chat', 'Describe it');
  await f.release();
  await f.press();
  assert.equal(f.sent.length, 1);
  await f.edit('Text-only follow-up');
  await f.press();
  assert.deepEqual(f.sent[1], { text: 'Text-only follow-up', images: undefined, later: undefined });
  assert.deepEqual(f.calls, ['start', 'chunk', 'finish']);
});

test('cancellation retains the caption and retry joins the same photo transfer', async t => {
  const f = await fixture(t, 'ios', 'code:example', 'Keep this caption');
  await f.press();
  await f.press('Cancel');
  assert.equal(f.buttons('Sending message').length, 0);
  assert.deepEqual(f.draft()?.images, [image]);
  assert.equal(f.draft()?.text, 'Keep this caption');
  await f.press();
  await f.release();
  assert.equal(f.sent.length, 1);
  assert.deepEqual(f.calls, ['start', 'chunk', 'finish']);
});

test('caption edits and revision, computer or account changes invalidate pending sends', async t => {
  for (const change of [{ scope: 'revision-2' }, { computer: 'another-computer' }, { account: 'another-account' }]) {
    const f = await fixture(t, 'android', 'worker:example', 'Original');
    await f.press();
    await f.edit('New caption');
    assert.equal(f.buttons('Sending message').length, 0);
    await f.press();
    await f.context(change);
    await f.release();
    assert.equal(f.sent.length, 0);
    assert.equal(f.buttons('Sending message').length, 0);
    assert.deepEqual(f.draft()?.images, [image]);
    assert.equal(f.draft()?.text, 'New caption');
  }
});

test('a late photo receipt does not send after cancellation without a retry', async t => {
  const f = await fixture(t, 'android', 'worker:example', 'Keep the photo');
  await f.press();
  await f.press('Cancel');
  await f.release();
  assert.equal(f.sent.length, 0);
  assert.equal(f.buttons('Sending message').length, 0);
  assert.deepEqual(f.draft(), { text: 'Keep the photo', images: [image] });
});

test('editing a caption during document preparation stops the original Send and reuses the completed transfer', async t => {
  const f = await fixture(t, 'android', 'worker:example', 'Original caption', false, document);
  assert.deepEqual(f.calls, ['document']);
  await f.press();
  assert.equal(f.buttons('Sending message').length, 1);
  await f.edit('Updated caption');
  await f.release();
  assert.equal(f.buttons('Sending message').length, 0);
  assert.equal(f.sent.length, 0);
  assert.deepEqual(f.draft(), { text: 'Updated caption', images: [document] });
  await f.press();
  assert.deepEqual(f.sent, [{ text: 'Updated caption', images: [document], later: undefined }]);
  assert.deepEqual(f.calls, ['document']);
});

test('upload failure uses the queue path and a rejected save retains the draft for retry', async t => {
  const f = await fixture(t, 'android', 'worker:example', 'Save this');
  const disk = deferred();
  f.persist(async () => { await disk.promise; return false; });
  await f.press();
  await f.failUpload();
  assert.equal(f.sent[0]?.later, 'Upload interrupted');
  await f.press('Sending message', 3);
  assert.equal(f.sent.length, 1);
  await act(async () => disk.resolve());
  assert.equal(f.draft()?.text, 'Save this');
  assert.deepEqual(f.draft()?.images, [image]);
  f.retryTransfer();
  f.persist(async () => {});
  await f.press();
  await f.release();
  assert.equal(f.sent.length, 2);
  assert.ok(f.sent[1]?.images?.[0]?.imageUpload);
  assert.deepEqual(f.draft(), { text: '' });
});

test('offline sends hand the local image to the outbox without waiting for a receipt', async t => {
  const f = await fixture(t, 'android', 'worker:example', 'Queue this', true);
  await f.context({ connection: 'offline' });
  await f.pick();
  await f.press();
  assert.equal(f.sent.length, 1);
  assert.deepEqual(f.sent[0]?.images, [image]);
  assert.deepEqual(f.calls, []);
});

test('an accepted send clears its draft even if the conversation gains a provider session while saving', async t => {
  const f = await fixture(t, 'ios', 'code:example', 'Start a new conversation');
  const disk = deferred();
  f.persist(() => disk.promise);
  await f.release();
  await f.press();
  assert.equal(f.sent.length, 1);
  await f.context({ sessionId: 'fixture-provider-session' });
  await act(async () => disk.resolve());
  assert.deepEqual(f.draft(), { text: '' });
});

test('changing workspaces aborts a pending control takeover before any image submission', async t => {
  const f = await fixture(t, 'ios', 'code:example', 'Keep this draft', true);
  await f.context({ connection: 'other_device' });
  await f.pick();
  await f.press();
  const signal = f.takeoverSignal();
  assert.equal(signal?.aborted, false);
  await f.context({ scope: 'revision-2' });
  assert.equal(signal?.aborted, true);
  await f.finishTakeover();
  assert.equal(f.sent.length, 0);
  assert.deepEqual(f.draft(), { text: 'Keep this draft', images: [image] });
});

for (const platform of ['ios', 'android'] as const) {
  test(`${platform}: Send release queues until the press shows steering feedback`, async t => {
    const box = await fixture(t, platform, 'code', 'Draft', true, image, true);
    const steered: [string, string | undefined][] = [];
    const steer = async (text: string, target?: string) => { steered.push([text, target]); };
    async function pressFor(ms: number, inside = true) {
      await box.touchDown();
      await box.advanceTouch(ms);
      await box.touchUp(inside);
      await box.advanceTouch(1200);
    }

    for (const duration of [100, 200, 400, 1200]) {
      const text = `Idle ${duration}`;
      await box.edit(text);
      await pressFor(duration);
      assert.equal(box.sent.filter(message => message.text === text).length, 1);
      assert.equal(box.draft()?.text, '');
    }
    assert.deepEqual(box.feedback, []);

    await box.turn('running', steer);
    for (const duration of [100, 200, 274]) {
      const text = `Running ${duration}`;
      await box.edit(text);
      await pressFor(duration);
      assert.equal(box.sent.filter(message => message.text === text).length, 1);
      assert.equal(box.draft()?.text, '');
    }
    assert.deepEqual(box.feedback, []);

    await box.edit('Change direction');
    for (const [duration, inside] of [[275, true], [500, true], [500, false]] as const) {
      await pressFor(duration, inside);
      assert.equal(box.draft()?.text, 'Change direction');
    }
    assert.deepEqual(box.feedback, ['light', 'light', 'light']);
    assert.equal(box.sent.length, 7);
    assert.deepEqual(steered, []);

    await box.touchDown();
    await box.advanceTouch(999);
    assert.deepEqual(steered, []);
    await box.advanceTouch(1);
    assert.deepEqual(steered, [['Change direction', 'running']]);
    await box.touchUp();
    assert.equal(box.sent.length, 7);
    assert.equal(box.draft()?.text, '');
    assert.deepEqual(box.feedback.slice(-2), ['light', 'medium']);
  });

  test(`${platform}: a turn change during a touch never submits a stale steer or sends twice`, async t => {
    const box = await fixture(t, platform, 'code', 'Turn starts', true, image, true);
    const steered: string[] = [];
    const steer = async (text: string) => { steered.push(text); };

    await box.touchDown();
    await box.advanceTouch(100);
    await box.turn('running', steer);
    await box.advanceTouch(1100);
    await box.touchUp();
    assert.deepEqual(box.feedback, []);
    assert.deepEqual(box.sent.map(message => message.text), ['Turn starts']);

    await box.edit('Turn ends before feedback');
    await box.touchDown();
    await box.advanceTouch(100);
    await box.turn();
    await box.advanceTouch(400);
    await box.touchUp();
    assert.deepEqual(box.feedback, []);
    assert.deepEqual(box.sent.map(message => message.text), ['Turn starts', 'Turn ends before feedback']);

    await box.edit('Turn replaced during hold');
    await box.turn('running', steer);
    await box.touchDown();
    await box.advanceTouch(500);
    await box.turn('replacement', steer);
    await box.advanceTouch(700);
    await box.touchUp();
    assert.ok(box.notice('There is no active turn to influence. Your draft is kept.'));
    assert.equal(box.draft()?.text, 'Turn replaced during hold');
    assert.deepEqual(steered, []);
    assert.equal(box.sent.length, 2);
  });

  test(`${platform}: holding Send never queues an unavailable, offline or retargeted draft`, async t => {
    const box = await fixture(t, platform, 'code', 'Change direction', true);
    const calls: string[] = [];
    const steer = async (text: string) => { calls.push(text); };
    await box.steer();
    assert.ok(box.notice('There is no active turn to influence. Your draft is kept.'));
    await box.turn('replacement', steer);
    await box.steer('finished');
    assert.ok(box.notice('There is no active turn to influence. Your draft is kept.'));
    await box.context({ connection: 'offline' });
    await box.steer('replacement');
    assert.ok(box.notice('Offline. Fixture'));
    assert.equal(box.draft()?.text, 'Change direction');
    assert.deepEqual(calls, []);
    assert.deepEqual(box.sent, []);
  });

  test(`${platform}: steering retains a rejected draft and clears it only after confirmation`, async t => {
    const box = await fixture(t, platform, 'code', 'Change direction', true);
    await box.turn('turn', async () => { throw new Error('This daemon cannot steer.'); });
    await box.steer('turn');
    assert.ok(box.notice('This daemon cannot steer. Your draft is kept.'));
    assert.equal(box.draft()?.text, 'Change direction');
    const accepted = deferred();
    const requests: unknown[][] = [];
    await box.turn('turn', async (text, target) => {
      requests.push([text, target]);
      await accepted.promise;
    });
    await box.steer('turn');
    await box.steer('turn');
    await box.press();
    assert.deepEqual(requests, [['Change direction', 'turn']]);
    assert.deepEqual(box.sent, []);
    assert.equal(box.draft()?.text, 'Change direction');
    await act(async () => accepted.resolve());
    assert.equal(box.draft()?.text, '');
  });
}

test('ios: the hardware steer shortcut sends on an idle chat and steers during a turn', async t => {
  const box = await fixture(t, 'ios', 'code', 'Start normally', true);
  await box.keyboardSteer();
  assert.deepEqual(box.sent.map(message => message.text), ['Start normally']);
  assert.equal(box.draft()?.text, '');

  await box.edit('Change direction');
  const steered: [string, string | undefined][] = [];
  await box.turn('running', async (text, target) => { steered.push([text, target]); });
  await box.keyboardSteer();
  assert.deepEqual(steered, [['Change direction', 'running']]);
  assert.equal(box.sent.length, 1);
  assert.equal(box.draft()?.text, '');
});
