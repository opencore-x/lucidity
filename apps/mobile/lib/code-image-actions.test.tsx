import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import test, { type TestContext } from 'node:test';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import type { ChatAttachment } from '@lucidity/shared';
import type { ChatAttachments } from '../components/code/chat-attachments';
import { clampImageOffset, imageSwipeStep } from './codeImageGestures';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function load<T>(module: string, modules: Record<string, unknown>): T {
  const output = ts.transpileModule(readFileSync(new URL(module, import.meta.url), 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function('exports', 'require', output)(exports, (name: string) => {
    if (name in modules) return modules[name];
    throw new Error(`Unexpected fixture dependency: ${name}`);
  });
  return exports as T;
}

const image = (id: string): ChatAttachment => ({
  id, name: `${id}.png`, sha256: 'a'.repeat(64), size: 1024, mediaType: 'image/png', origin: 'upload',
});

async function fixture(t: TestContext, attachments: ChatAttachment[]) {
  let pairing = { account: 'account-a', presence: { computer: { id: 'computer-a' } } };
  let props = { attachments, computerId: 'computer-a', requestId: 'request-a', messageId: 'message-a', dark: true };
  const alerts: string[] = [];
  const originals: string[] = [];
  const shares: string[] = [];
  const files: string[] = [];
  const cached = new Map<string, string>();
  const requests = new Map<string, (uri: string) => void>();
  let heldPicker: Promise<Directory> | undefined;
  class Directory {
    path: string;
    exists = false;
    constructor(...parts: string[]) { this.path = parts.join('/'); }
    static pickDirectoryAsync() { return heldPicker ?? Promise.resolve(new Directory('/files')); }
    create() { this.exists = true; }
    delete() { this.exists = false; }
  }
  class File {
    path: string;
    constructor(directory: Directory | string, name?: string) { this.path = typeof directory === 'string' ? directory : `${directory.path}/${name}`; }
    async copy(to: File | Directory, options?: { overwrite: boolean }) {
      if (to instanceof Directory) {
        assert.equal(options?.overwrite, false);
        files.push(this.path);
      }
    }
  }
  const moduleRoot = '../components/code/';
  const computerStore = Object.assign((select: (state: typeof pairing) => unknown) => select(pairing), { getState: () => pairing });
  const draftStore = Object.assign((select: (state: { account: string }) => unknown) => select(pairing), { getState: () => pairing });
  const cachedChatAttachment = async (attachment: ChatAttachment) => {
    if (attachment.deleted) return;
    if (cached.has(attachment.id)) return cached.get(attachment.id);
    originals.push(attachment.id);
    return new Promise<string>(resolve => requests.set(attachment.id, uri => {
      cached.set(attachment.id, uri);
      resolve(uri);
    }));
  };
  const modules: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': jsx,
    'react-native': { View: 'View', Text: 'Text', Image: 'Image', Pressable: 'Pressable', Modal: 'Modal',
      ActivityIndicator: 'ActivityIndicator', ScrollView: 'ScrollView',
      StyleSheet: { create: (input: unknown) => input, absoluteFillObject: {}, hairlineWidth: 1 },
      Alert: { alert: (title: string) => alerts.push(title) } },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 50, left: 0, right: 0, bottom: 20 }) },
    'react-native-gesture-handler': { GestureHandlerRootView: 'GestureHandlerRootView' },
    'lucide-react-native': Object.fromEntries(['Download', 'FileText', 'Play', 'Share2', 'X', 'ChevronLeft', 'ChevronRight'].map(name => [name, name])),
    '@/stores/computerDraftStore': { useComputerDraftStore: draftStore },
    '@/stores/computerStore': { useComputerStore: computerStore },
    '@/lib/chatAttachmentCache': { cachedChatAttachment },
    '@/lib/playVideo': { playVideo: () => {} },
    '@/components/native/lucidChatShared': { useCodeColumn: () => ({ content: 340 }) },
    'expo-crypto': { randomUUID: () => 'fixture' },
    'expo-file-system': { Directory, File, Paths: { cache: '/cache' } },
    'expo-sharing': { isAvailableAsync: async () => true, shareAsync: async (uri: string) => { shares.push(uri); } },
    './zoomable-chat-image': { ZoomableChatImage: 'ZoomableChatImage' },
  };
  modules['./chat-attachment-actions'] = load(moduleRoot + 'chat-attachment-actions.ts', modules);
  modules['./chat-attachment-image'] = load(moduleRoot + 'chat-attachment-image.tsx', modules);
  const { ChatAttachments: Cards } = load<{ ChatAttachments: typeof ChatAttachments }>(moduleRoot + 'chat-attachments.tsx', modules);
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(<Cards {...props} />); });
  t.after(async () => act(() => tree.unmount()));
  const button = (label: string) => tree.root.findAllByProps({ accessibilityLabel: label }).find(node => String(node.type) === 'Pressable')!;
  const press = async (label: string) => act(async () => {
    const node = button(label);
    assert.ok(node, label);
    assert.equal(!!node.props.disabled, false, label);
    node.props.onPress();
  });
  return {
    originals, shares, files, alerts, button, press,
    viewer: () => tree.root.findAll(node => String(node.type) === 'Modal'),
    preview: () => tree.root.findAll(node => String(node.type) === 'ZoomableChatImage')[0]!,
    position: (label: string) => tree.root.findAllByProps({ accessibilityLabel: label }).length,
    finish: (id: string) => act(async () => requests.get(id)?.(`file:///cache/${id}.png`)),
    switchComputer: async () => act(async () => {
      pairing = { ...pairing, presence: { computer: { id: 'computer-b' } } };
      tree.update(<Cards {...props} />);
    }),
    update: (next: ChatAttachment[]) => act(async () => {
      props = { ...props, attachments: next };
      tree.update(<Cards {...props} />);
    }),
    switchMessage: () => act(async () => {
      props = { ...props, messageId: 'message-b' };
      tree.update(<Cards {...props} />);
    }),
    holdFolder: () => {
      let release!: (value: Directory) => void;
      heldPicker = new Promise(resolve => { release = resolve; });
      return () => act(async () => release(new Directory('/files')));
    },
  };
}

test('chat and viewer export the requested original through the same scoped cache', async t => {
  const f = await fixture(t, [image('first'), image('second')]);
  assert.deepEqual(f.originals, []);
  await f.press('Save first.png to Files');
  await f.finish('first');
  assert.deepEqual(f.files, ['/cache/code-export-fixture/first.png']);
  await f.press('Open first.png');
  assert.equal(f.viewer().length, 1);
  const modal = f.viewer()[0]!;
  const viewerShare = modal.findAll(node => String(node.type) === 'Pressable' && node.props.accessibilityLabel === 'Share first.png')[0]!;
  await act(async () => { viewerShare.props.onPress(); });
  assert.deepEqual(f.originals, ['first'], 'the cached original is reused');
  assert.deepEqual(f.shares, ['file:///cache/first.png']);
});

test('a computer switch while the Files picker is open prevents the pending export', async t => {
  const f = await fixture(t, [image('first')]);
  const closeFolder = f.holdFolder();
  await f.press('Save first.png to Files');
  await f.finish('first');
  await f.switchComputer();
  await closeFolder();
  assert.deepEqual(f.files, []);
  assert.deepEqual(f.alerts, []);
});

test('closing a viewer or revoking its receipt discards its outstanding image result', async t => {
  const first = image('first');
  const f = await fixture(t, [first]);
  await f.press('Open first.png');
  await f.press('Close image');
  await f.finish('first');
  assert.equal(f.viewer().length, 0);
  await f.press('Open first.png');
  await f.update([{ ...first, deleted: true }]);
  assert.equal(f.viewer().length, 0);
});

test('buttons and swipe steps navigate only current-message images on demand', async t => {
  const f = await fixture(t, [
    image('first'), { ...image('video'), mediaType: 'video/mp4' }, { ...image('deleted'), deleted: true }, image('second'),
  ]);
  assert.deepEqual(f.originals, []);
  await f.press('Open first.png');
  assert.equal(f.position('Image 1 of 2'), 1);
  assert.equal(f.button('Previous image').props.disabled, true);
  assert.deepEqual(f.originals, ['first']);
  const firstMove = f.preview().props.move;
  await act(async () => firstMove(imageSwipeStep(-100, 10, 1, false)));
  assert.equal(f.position('Image 2 of 2'), 1);
  assert.equal(f.button('Next image').props.disabled, true);
  assert.deepEqual(f.originals, ['first', 'second']);
  await f.finish('second');
  await f.finish('first');
  assert.equal(f.preview().props.uri, 'file:///cache/second.png');
  await f.press('Previous image');
  assert.equal(f.preview().props.uri, 'file:///cache/first.png');
  await f.press('Next image');
  assert.equal(f.position('Image 2 of 2'), 1);
  assert.deepEqual(f.originals, ['first', 'second']);
  await f.switchMessage();
  assert.equal(f.viewer().length, 0);
});

test('vertical swipes, short drags and zoomed pans do not navigate', () => {
  assert.equal(imageSwipeStep(-100, 10, 1, false), 1);
  assert.equal(imageSwipeStep(100, -10, 1, false), -1);
  assert.equal(imageSwipeStep(40, 0, 1, false), 0);
  assert.equal(imageSwipeStep(-100, 140, 1, false), 0);
  assert.equal(imageSwipeStep(-100, 10, 2, false), 0);
  assert.equal(imageSwipeStep(-100, 10, 1, true), 0);
  const viewport = { width: 300, height: 500 };
  const wide = { width: 1000, height: 500 };
  assert.deepEqual(clampImageOffset({ x: 500, y: -500 }, 3, viewport, wide), { x: 300, y: 0 });
  assert.deepEqual(clampImageOffset({ x: 100, y: -100 }, 1, viewport, wide), { x: 0, y: 0 });
});
