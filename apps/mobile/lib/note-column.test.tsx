import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const native = (name: string) => {
  const Stub = (props: any) => React.createElement(name, props, props.children);
  Stub.displayName = name;
  return Stub;
};
const natives = (...names: string[]) => Object.fromEntries(names.map((name) => [name, native(name)]));

// The production document with stubbed native views. Reads the styles it asks for, not pixels.
async function render(editing: boolean) {
  const mocks: Record<string, unknown> = {
    react: React,
    'react/jsx-runtime': jsx,
    'react-native': {
      ...natives('ActivityIndicator', 'KeyboardAvoidingView', 'Pressable', 'ScrollView', 'Text', 'TextInput', 'View'),
      Alert: {}, Linking: {}, Platform: { OS: 'ios' },
      Keyboard: { isVisible: () => false, addListener: () => ({ remove() {} }) },
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    'lucide-react-native': natives('Bold', 'BookOpen', 'Check', 'Code2', 'FileText', 'Heading2', 'Link2', 'List', 'Pencil'),
    'react-native-markdown-display': { __esModule: true, default: native('Markdown'), renderRules: {} },
    'expo-blur': natives('BlurTargetView', 'BlurView'),
    '@react-native-masked-view/masked-view': { __esModule: true, default: native('MaskedView') },
    'expo-linear-gradient': natives('LinearGradient'),
    '@lucidity/shared': { parseFrontmatter: (body: string) => ({ body }), findLiteralRange: () => null },
    '@/hooks/useColorScheme': { useColorScheme: () => ({ colorScheme: 'dark' }), useThemeColors: () => ({}) },
    '@/lib/fonts': { FONTS: {} },
    '@/lib/notes/vault-browser': { obsidianMarkdown: (body: string) => body },
    '@/lib/notes/markdown-edit': { insertMarkdown: () => {} },
  };
  const output = ts.transpileModule(
    readFileSync(new URL('../components/native/note-document.tsx', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }
  ).outputText;
  const exports: any = {};
  new Function('exports', 'require', output)(exports, (name: string) => {
    assert.ok(name in mocks, `Unexpected dependency: ${name}`);
    return mocks[name];
  });
  let view!: ReactTestRenderer;
  await act(async () => {
    view = create(React.createElement(exports.NoteDocument, {
      path: 'A.md', body: '# A', draft: '# A', editing, dirty: false, saving: false,
      onDraftChange() {}, onBeginEditing() {}, onSave() {}, onOpenLink: () => false,
    }));
  });
  return view;
}

// 720 is wider than any portrait phone, so the cap only ever takes effect on a tablet.
const column = ({ width, maxWidth, alignSelf }: any) => ({ width, maxWidth, alignSelf });
const expected = { width: '100%', maxWidth: 720, alignSelf: 'center' };

test('the rendered note is held to a centred column', async () => {
  const view = await render(false);
  const reading = view.root.findByProps({ testID: 'note-reading-content' });
  assert.deepEqual(column(reading.props.contentContainerStyle), expected);
});

test('the editor uses the same column as the rendered note', async () => {
  const view = await render(true);
  const editor = view.root.findByProps({ accessibilityLabel: 'Markdown source' });
  assert.deepEqual(column(editor.props.style), expected);
  assert.equal(editor.props.style.flex, 1);
});
