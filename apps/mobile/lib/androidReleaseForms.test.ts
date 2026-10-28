import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';
import { URL } from 'node:url';
import * as React from 'react';
import { create, act } from 'react-test-renderer';
import ts from 'typescript';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const require = createRequire(import.meta.url);
function component(file: string, mocks: Record<string, any>) {
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const exports: any = {};
  runInNewContext(code, {
    exports,
    Date,
    Error,
    console,
    require(name: string) {
      if (name === 'react' || name === 'react/jsx-runtime') return require(name);
      if (name in mocks) return mocks[name];
      throw new Error(`Unmocked import ${name}`);
    },
  });
  return exports;
}
const projects = Array.from({ length: 12 }, (_, i) => ({
  id: `p${i}`,
  name: `Project ${i}`,
  organizationId: 'org',
  isArchived: false,
}));
const modifiers = new Proxy(
  {},
  { get: (_, name) => (name === 'shapes' ? { rectangle() {} } : () => ({})) },
);
const ui = Object.fromEntries(
  [
    'Host',
    'List',
    'Section',
    'HStack',
    'VStack',
    'Spacer',
    'Button',
    'Image',
    'Text',
    'TextField',
    'Picker',
    'Menu',
  ].map((name) => [name, name]),
);
const native = Object.fromEntries(
  [
    'View',
    'ActivityIndicator',
    'KeyboardAvoidingView',
    'Modal',
    'Pressable',
    'ScrollView',
    'Switch',
    'Text',
    'TextInput',
  ].map((name) => [name, name]),
);
const common = {
  'react-native': {
    ...native,
    Alert: {
      alert() {},
      prompt() {
        throw new Error('Android cannot prompt');
      },
    },
    Platform: { OS: 'android' },
    Keyboard: { dismiss() {} },
  },
  '@expo/ui/swift-ui': ui,
  '@/lib/ui/modifiers': modifiers,
  '@/hooks/useColorScheme': { useColorScheme: () => ({ colorScheme: 'dark' }) },
  '@/hooks/useProjects': { useProjects: () => ({ data: projects }) },
};

test('Android standup creation retains a failed draft and can select beyond the first eight projects', async () => {
  const writes: any[] = [];
  let fail = true;
  const { default: Screen } = component('../app/standups/[orgId].tsx', {
    ...common,
    'expo-router': {
      Stack: { Screen: 'Screen' },
      useLocalSearchParams: () => ({ orgId: 'org' }),
      useRouter: () => ({ push() {} }),
    },
    '@/lib/theme': { COLORS: { dark: { background: '#111' } } },
    '@/lib/layout': { layout: {} },
    '@/components/native/ListBottomInset': { ListBottomInset: 'BottomInset' },
    '@/components/native/LoadFailed': { LoadFailed: 'LoadFailed' },
    '@/hooks/useStandup': {
      useStandups: () => ({ data: [] }),
      useCreateStandup: () => ({
        isPending: false,
        mutateAsync: async (data: any) => {
          if (fail) {
            fail = false;
            throw new Error('Try again');
          }
          writes.push(data);
        },
      }),
    },
    '@/hooks/useOrganizations': { useOrganization: () => ({ data: { viewerRole: 'owner' } }) },
    '@/hooks/useCommandScreen': { useCommandOrganization() {} },
  });
  let root: any;
  await act(async () => {
    root = create(React.createElement(Screen));
  });
  const buttons = () => root.root.findAllByType('Button');
  await act(async () => {
    buttons()
      .find((node: any) => !node.props.label)
      .props.onPress();
  });
  assert.equal(root.root.findByType('Picker').props.children.length, 12);
  await act(async () => {
    root.root.findByType('TextField').props.onTextChange('  Shipping  ');
    root.root.findByType('Picker').props.onSelectionChange('p11');
  });
  await act(async () => {
    buttons()
      .find((node: any) => node.props.label === 'Start standup')
      .props.onPress();
  });
  assert.equal(writes.length, 0);
  assert.ok(
    root.root.findAllByType('Text').some((node: any) => node.props.children === 'Try again'),
  );
  await act(async () => {
    buttons()
      .find((node: any) => node.props.label === 'Start standup')
      .props.onPress();
  });
  assert.deepEqual(JSON.parse(JSON.stringify(writes)), [
    { title: 'Shipping', projectIds: ['p11'] },
  ]);
  assert.equal(root.root.findAllByType('TextField').length, 0);
  await act(async () => root.unmount());
});
