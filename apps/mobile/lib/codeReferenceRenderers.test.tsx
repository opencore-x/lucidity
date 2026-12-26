import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import MarkdownIt from 'markdown-it';
import { githubRepository, type Task } from '@lucidity/shared';
import { useSheetStore } from '../stores/sheetStore';
import * as codeTaskLinks from './codeTaskLinks';
import * as codeReferences from './codeReferences';
import * as markdownTable from '../components/native/markdownTable';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const compile = (path: string) => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const isHost = (name: string) => (node: ReactTestInstance) => String(node.type) === name;
const external: string[] = [];
const shared = {
  react: React, 'react/jsx-runtime': jsx, 'markdown-it': { default: MarkdownIt },
  'expo-constants': { default: {} }, '@/lib/recallSources': { recallMarkdown: (text: string) => text },
  '@/lib/codeTaskLinks': codeTaskLinks, '@/lib/codeReferences': codeReferences,
};
function load<T>(path: string, modules: Record<string, unknown>): T {
  const exports = {} as T;
  new Function('exports', 'require', compile(path))(exports, (name: string) => {
    assert.ok(name in modules, `Unexpected module ${name}`);
    return modules[name];
  });
  return exports;
}
const modifier = () => ({});
const ios = load<typeof import('../components/native/MarkdownView')>('../components/native/MarkdownView.tsx', {
  ...shared,
  '@expo/ui/swift-ui': { VStack: 'VStack', HStack: 'HStack', Text: 'Text', Divider: 'Divider', ScrollView: 'ScrollView' },
  './markdownTable': markdownTable,
  './CodeSelectableText': { CodeSelectableText: 'CodeSelectableText', CodeSelectionContext: React.createContext(null) },
  '@/lib/ui/modifiers': { font: modifier, foregroundStyle: modifier, background: modifier, cornerRadius: modifier,
    padding: modifier, frame: modifier, fixedSize: modifier, multilineTextAlignment: modifier },
});
const android = load<typeof import('../components/native/MarkdownView.android')>('../components/native/MarkdownView.android.tsx', {
  ...shared,
  'react-native': { View: 'View', Text: 'Text', ScrollView: 'ScrollView', Linking: { openURL: (url: string) => external.push(url) },
    StyleSheet: { create: (styles: unknown) => styles } },
  './markdownTable': markdownTable,
  '@/lib/theme': { COLORS: { dark: {} } }, '@/lib/androidTheme': { ANDROID_ACCENT: {} },
});

const content = 'see issue #232 and LUCI-638\n\n`#9 LUCI-9` and [#10](https://example.test/ten)\n\n```\n#11 LUCI-11\n```';
const issue = 'https://github.com/acme/widgets/issues/232';
const repository = githubRepository('https://github.com/acme/widgets');
const task = { id: '019dd044-9b22-7040-a7df-11c932265af4', title: 'Synthetic task' } as Task;

function tree(View: typeof ios.MarkdownView, references: { repository?: typeof repository } | null,
  open: ((url: string) => boolean) | null) {
  return <codeTaskLinks.CodeTaskLinkContext.Provider value={open}>
    <codeReferences.CodeReferenceContext.Provider value={references}>
      <View dark content={content} />
    </codeReferences.CodeReferenceContext.Provider>
  </codeTaskLinks.CodeTaskLinkContext.Provider>;
}

test('iOS hands SwiftUI Markdown links that its task interception and the system can open', async () => {
  let view!: ReactTestRenderer;
  const texts = () => view.root.findAll(isHost('Text')).map(node => node.props.children);
  await act(() => { view = create(tree(ios.MarkdownView, { repository }, null)); });
  assert.deepEqual(texts(), [`see issue [#232](${issue}) and [LUCI-638](/task/LUCI-638)`,
    '`#9 LUCI-9` and [#10](https://example.test/ten)', '#11 LUCI-11']);
  // The native modifier receives this pattern; only the task link is handled in the app.
  const pattern = new RegExp(codeTaskLinks.codeTaskLink.source, 'i');
  assert.deepEqual([pattern.test('/task/LUCI-638'), pattern.test(issue)], [true, false]);
  await act(() => view.update(tree(ios.MarkdownView, {}, null)));
  assert.equal(texts()[0], 'see issue #232 and [LUCI-638](/task/LUCI-638)');
  await act(() => view.update(tree(ios.MarkdownView, null, null)));
  assert.equal(texts()[0], 'see issue #232 and LUCI-638');
  await act(() => view.unmount());
});

test('Android taps open the issue in the system and the task inside the app', async () => {
  useSheetStore.getState().resetState();
  external.length = 0;
  const resolved: string[] = [];
  const links = codeTaskLinks.createCodeTaskLinks(async () => { throw Error('UUID route unused'); }, () => assert.fail('failed'),
    codeTaskLinks.taskIdentifierResolver(async path => { resolved.push(path); return { task, matchedOn: 'LUCI-638' }; }));
  let view!: ReactTestRenderer;
  const tap = () => view.root.findAll(node => isHost('Text')(node) && !!node.props.onPress)
    .map(node => { node.props.onPress(); return node.props.children; });
  await act(() => { view = create(tree(android.MarkdownView, { repository }, links.open)); });
  assert.deepEqual(tap(), ['#232', 'LUCI-638', '#10']);
  await act(async () => { await new Promise(resolve => setImmediate(resolve)); });
  assert.deepEqual(external, [issue, 'https://example.test/ten']);
  assert.deepEqual(resolved, ['/api/tasks/by-identifier/LUCI-638']);
  assert.deepEqual(useSheetStore.getState().taskStack, [task]);

  external.length = 0;
  await act(() => view.update(tree(android.MarkdownView, {}, null)));
  assert.deepEqual(tap(), ['LUCI-638', '#10']);
  assert.deepEqual(external, ['https://example.test/ten']);
  await act(() => view.unmount());
});
