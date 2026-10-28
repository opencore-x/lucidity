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
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports: any = {};
  runInNewContext(code, {
    exports,
    require(name: string) {
      if (name === 'react' || name === 'react/jsx-runtime') return require(name);
      if (name in mocks) return mocks[name];
      throw new Error(`Unmocked import ${name}`);
    },
  });
  return exports;
}
const ui = Object.fromEntries(
  ['Button', 'Host', 'HStack', 'Image', 'Menu', 'RNHostView', 'Section', 'Spacer', 'Text'].map(
    (name) => [name, name],
  ),
);
const List = Object.assign((props: any) => React.createElement('List', props), {
  ForEach: 'ForEach',
});
const mods = new Proxy(
  {},
  { get: (_, name) => (name === 'shapes' ? { rectangle() {} } : () => ({})) },
);

test('Android tab controls reorder with SwiftUI destination semantics and protect pinned/minimum slots', async () => {
  let keys = ['dash', 'chat', 'search'];
  const destinations = () =>
    keys.map((key) => ({ key, label: key, sfSymbol: 'checkmark', pinned: key === 'dash' }));
  const state = {
    setBarSlots: (next: string[]) => {
      keys = next;
    },
    addSlot() {},
    removeSlot: (key: string) => {
      keys = keys.filter((k) => k !== key);
    },
  };
  const { default: Screen } = component('../app/tab-bar.tsx', {
    'react-native': { Platform: { OS: 'android' }, useWindowDimensions: () => ({ width: 400 }) },
    '@expo/ui/swift-ui': { ...ui, List },
    '@/lib/ui/modifiers': mods,
    '@/lib/headerConfig': {},
    '@/hooks/useColorScheme': { useColorScheme: () => ({ colorScheme: 'dark' }) },
    '@/lib/responsive': { useIsLargeScreen: () => false },
    '@/hooks/useTabSlots': { useTabSlots: () => ({ destinations: destinations(), overflow: [] }) },
    '@/stores/navPrefsStore': {
      MIN_BAR_SLOTS: 2,
      MAX_BAR_SLOTS: 5,
      useNavPrefsStore: (selector: any) => selector(state),
    },
    '@/components/tabbar/TabBarPreview': { TabBarPreview: 'Preview' },
  });
  let root: any;
  await act(async () => {
    root = create(React.createElement(Screen));
  });
  const menus = () => root.root.findAllByType('Menu');
  const labels = (menu: any) => menu.findAllByType('Button').map((node: any) => node.props.label);
  assert.deepEqual(labels(menus()[0]), ['Move down']);
  await act(async () => menus()[0].findByType('Button').props.onPress());
  assert.deepEqual(keys, ['chat', 'dash', 'search']);
  await act(async () => root.update(React.createElement(Screen)));
  await act(async () =>
    menus()[2]
      .findAllByType('Button')
      .find((node: any) => node.props.label === 'Move to menu')
      .props.onPress(),
  );
  assert.deepEqual(keys, ['chat', 'dash']);
  await act(async () => root.update(React.createElement(Screen)));
  assert.ok(menus().every((menu: any) => !labels(menu).includes('Move to menu')));
  await act(async () => root.unmount());
});

test('Android project ordering exposes valid moves only when the caller allows ordering', async () => {
  const writes: any[] = [];
  const { ProjectTaskList } = component('../components/native/project-task-list.android.tsx', {
    'react-native': {
      FlatList: 'FlatList',
      View: 'View',
      Text: 'Text',
      StyleSheet: { create: (v: any) => v },
    },
    '@expo/ui/swift-ui': ui,
    '@/lib/ui/modifiers': mods,
    '@/components/tabbar/chrome': { useRNBarReserve: () => 0 },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@/hooks/useColorScheme': { useColorScheme: () => ({ colorScheme: 'dark' }) },
    '@/lib/androidTheme': { SURFACES: { dark: {} } },
  });
  const tasks = [
    { id: 'a', title: 'A' },
    { id: 'b', title: 'B' },
    { id: 'c', title: 'C' },
  ];
  const props = {
    tasks,
    renderTask: (task: any) => React.createElement('Text', {}, task.title),
    onRefresh: async () => {},
    onMove: (from: number[], to: number) => writes.push([from, to]),
  };
  let root: any;
  let row: any;
  await act(async () => {
    root = create(React.createElement(ProjectTaskList, props));
  });
  await act(async () => {
    row = create(root.root.findByType('FlatList').props.renderItem({ item: tasks[1], index: 1 }));
  });
  await act(async () => row.root.findAllByType('Button')[1].props.onPress());
  assert.deepEqual(JSON.parse(JSON.stringify(writes)), [[[1], 3]]);
  await act(async () =>
    root.update(React.createElement(ProjectTaskList, { ...props, onMove: undefined })),
  );
  await act(async () =>
    row.update(root.root.findByType('FlatList').props.renderItem({ item: tasks[0], index: 0 })),
  );
  assert.equal(row.root.findAllByType('Menu').length, 0);
  await act(async () => {
    root.unmount();
    row.unmount();
  });
});
