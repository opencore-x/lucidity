import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import type { ConversationSource } from '@lucidity/shared';
import type { CodeMessageReply } from '@/hooks/useCodeMessageReply';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const styles = { create: (value: unknown) => value, hairlineWidth: 1 };
const modules: Record<string, unknown> = {
  'react/jsx-runtime': jsx,
  'react-native': { Pressable: 'Pressable', StyleSheet: styles, Text: 'Text', View: 'View' },
  'lucide-react-native': { Reply: 'Reply', X: 'X' },
  '@/hooks/useColorScheme': { useThemeColors: () => ({ card: '#222222', border: '#333333', foreground: '#ffffff', mutedForeground: '#cccccc' }) },
};
const components = {} as typeof import('@/components/code/CodeReplyReference');
const code = ts.transpileModule(readFileSync(new URL('../components/code/CodeReplyReference.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
new Function('exports', 'require', code)(components, (name: string) => modules[name]);

const original: ConversationSource = {
  version: 1, conversationId: 'conversation', kind: 'reply', messageId: 'message', revision: 'a'.repeat(64),
};

test('the tagged draft shows a one-line preview, keeps the unsupported state visible, and removes only the reference', async () => {
  let removed = false;
  const reply: CodeMessageReply = {
    draft: { scope: { account: 'account', computer: 'computer', repoId: 'repo', revision: '0' },
      messageId: 'message', excerpt: 'The earlier answer', role: 'assistant' },
    scopeKey: 'scope', matching: true, canSelect: true, notice: 'Update Lucidity on your computer to reply.',
    select: () => true, prepare: () => undefined, open() {}, retry: undefined,
    remove: () => { removed = true; },
  };
  let view!: ReactTestRenderer;
  await act(() => { view = create(<components.CodeReplyDraftPreview reply={reply} />); });
  const label = view.root.findAllByProps({ children: 'The earlier answer' }).find(node => node.props.numberOfLines === 1);
  assert.ok(label);
  assert.ok(view.root.findAllByProps({ accessibilityLiveRegion: 'polite' }).length);
  await act(() => { view.root.findByProps({ accessibilityLabel: 'Remove message reference' }).props.onPress(); });
  assert.equal(removed, true);
  await act(() => { view.update(<components.CodeReplyDraftPreview reply={{ ...reply, matching: false }} />); });
  assert.equal(view.root.findAllByProps({ children: 'The earlier answer' }).length, 0, 'an old scope does not expose its excerpt');
  await act(() => view.unmount());
});

test('a sent reference opens the exact saved source', async () => {
  let opened: ConversationSource | undefined;
  let view!: ReactTestRenderer;
  await act(() => { view = create(<components.SentCodeReplyReference source={original} onOpen={source => { opened = source; }} />); });
  await act(() => { view.root.findByProps({ accessibilityLabel: 'View original message' }).props.onPress(); });
  assert.deepEqual(opened, original);
  await act(() => view.unmount());
});
