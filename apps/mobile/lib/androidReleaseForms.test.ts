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

test('Android request validates quantity, preserves a failed form, and saves the latest typed values once', async () => {
  let closed = 0;
  let fail = true;
  const writes: any[] = [];
  const state = {
    isPresented: true,
    organizationId: 'org',
    request: null,
    draft: null,
    close: () => {
      closed++;
    },
    onDismissed() {},
  };
  const store = Object.assign(() => state, { getState: () => state });
  const mutation = {
    isPending: false,
    mutateAsync: async (data: any) => {
      if (fail) {
        fail = false;
        throw new Error('Try again');
      }
      writes.push(data);
    },
  };
  const { GlobalRequestSheet } = component(
    '../components/RequestSheet/GlobalRequestSheet.android.tsx',
    {
      ...common,
      'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
      '@react-native-community/datetimepicker': { DateTimePickerAndroid: { open() {} } },
      '@lucidity/shared': { REQUEST_STATUS_LABELS: {} },
      '@/stores/requestSheetStore': { useRequestSheetStore: store },
      '@/lib/androidTheme': { SURFACES: { dark: {} } },
      '@/lib/fonts': { FONTS: {} },
      '@/hooks/useRequests': {
        useRequests: () => ({ data: [] }),
        useCreateRequest: () => mutation,
        useUpdateRequest: () => mutation,
      },
      '@/hooks/useVoiceInput': { useVoiceInput: () => ({}) },
      '@/lib/procurement/parseRequest': { parseRequest() {} },
      '@/lib/reportContent': { openContentReport() {} },
      './request-assignee-menu': { RequestAssigneeMenu: 'Assignee' },
    },
  );
  let root: any;
  await act(async () => {
    root = create(React.createElement(GlobalRequestSheet));
  });
  const input = (label: string) =>
    root.root
      .findAllByType('TextInput')
      .find((node: any) => node.props.accessibilityLabel === label);
  const send = () =>
    root.root
      .findAllByType('Pressable')
      .find((node: any) => node.props.accessibilityLabel === 'Send request');
  assert.equal(send().props.disabled, true);
  await act(async () => {
    input('Request title').props.onChangeText('New lamps');
    input('Quantity').props.onChangeText('0');
  });
  await act(async () => send().props.onPress());
  assert.ok(
    root.root
      .findAllByType('Text')
      .some((node: any) => String(node.props.children).includes('whole number')),
  );
  await act(async () => {
    input('Quantity').props.onChangeText('4');
    input('Request notes').props.onChangeText('Keep this draft');
    root.root.findByType('Switch').props.onValueChange(true);
  });
  await act(async () => send().props.onPress());
  assert.equal(closed, 0);
  assert.equal(input('Request title').props.value, 'New lamps');
  assert.ok(
    root.root.findAllByType('Text').some((node: any) => node.props.children === 'Try again'),
  );
  await act(async () => {
    send().props.onPress();
    send().props.onPress();
  });
  assert.equal(writes.length, 1);
  assert.equal(closed, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(writes[0])), {
    organizationId: 'org',
    kind: 'procurement',
    title: 'New lamps',
    quantity: 4,
    forProjectId: null,
    dueDate: null,
    notes: 'Keep this draft',
    isPrivate: true,
  });
  await act(async () => root.unmount());
});
