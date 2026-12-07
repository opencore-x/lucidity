import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const stubs = new Map<string, any>();
function stub(name: string) {
  if (!stubs.has(name)) {
    const Stub: any = (props: any) => React.createElement(name, props, props.children);
    Stub.displayName = name;
    stubs.set(name, Stub);
  }
  return stubs.get(name);
}

/** Capitalised exports a screen only renders become named stubs; anything else must be given. */
const moduleOf = (given: Record<string, unknown> = {}) =>
  new Proxy(given, {
    get: (target, name: string) => {
      if (name in target) return target[name];
      if (/^[A-Z]\w*[a-z]/.test(name)) return stub(name);
      return undefined;
    },
  });

function load(path: string, require: (name: string) => unknown): any {
  const output = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const exports: any = {};
  new Function('exports', 'require', output)(exports, require);
  return exports;
}

// The production screens with stubbed native views and data. Reads the modifiers they ask for.
async function render(screen: string, width: number) {
  let headerRight: (() => React.ReactElement) | undefined;
  const dimensions = () => ({ width, height: 900 });
  const reactNative = moduleOf({ useWindowDimensions: dimensions, Platform: { OS: 'ios' }, Alert: {}, ActionSheetIOS: {} });
  const responsive = load('./responsive.ts', () => reactNative);
  const list = (data: unknown) => () => ({ data, isLoading: false, isError: false, refetch() {} });
  const mutation = () => ({ mutate() {}, mutateAsync: async () => {} });
  const store = (state: object) => (select: (s: any) => unknown) => select(state);
  const mocks: Record<string, unknown> = {
    react: React,
    'react/jsx-runtime': jsx,
    'react-native': reactNative,
    '@/lib/responsive': responsive,
    'expo-router': moduleOf({
      Stack: { Screen: ({ options }: any) => ((headerRight = options.headerRight), null) },
      useRouter: () => ({ push() {} }),
      useLocalSearchParams: () => ({}),
      useSegments: () => [],
      useFocusEffect() {},
    }),
    '@expo/ui/swift-ui': moduleOf({
      SwipeActions: Object.assign(stub('SwipeActions'), { Actions: stub('Actions') }),
      useNativeState: () => ({ value: null }),
    }),
    '@/lib/ui/modifiers': new Proxy({ shapes: { rectangle: () => 'rectangle' } } as Record<string, unknown>, {
      get: (target, name: string) => target[name] ?? ((value: unknown) => ({ [name]: value })),
    }),
    '@/components/native/deck/JumpRow': moduleOf(load('../components/native/deck/destinations.ts', () => ({}))),
    '@/components/tabbar/chrome': { useBarReserve: () => 49 },
    '@/lib/collapsingTitle': { useCollapsingTitle: () => ({}) },
    '@/hooks/useColorScheme': { useColorScheme: () => ({ colorScheme: 'dark' }) },
    '@/lib/layout': { layout: {} },
    '@/lib/theme': { COLORS: { dark: {} } },
    '@/hooks/useTasks': {
      useTasks: list([]), useTaskSearch: list([]), useProjectTaskCounts: list(new Map()), useCreateTask: mutation,
    },
    '@/hooks/useProjects': { useProjects: list([{ id: 'p', name: 'P' }]), useDeleteProject: mutation },
    '@/hooks/useMilestones': { useAllMilestones: list([]), useCreateMilestone: mutation },
    '@/hooks/useGoals': { useGoals: list(undefined) },
    '@/hooks/useOrganizations': { useOrganizations: list([]), useDiscoverableOrganizations: list([]) },
    '@/hooks/useSubtaskProgress': { useSubtaskProgressMap: () => new Map() },
    '@/hooks/useQuickAdd': { useQuickAddProjects: () => [] },
    '@/hooks/useCommandScreen': { useCommandScreen() {} },
    '@/hooks/useProjectCapture': { useProjectCapture: () => ({ requests: [] }) },
    '@/hooks/useUndoableDeleteMilestone': { useUndoableDeleteMilestone: () => ({}) },
    '@/stores/milestoneFilterStore': { useMilestoneFilterStore: store({ selectedProjectId: null }) },
    '@/stores/projectSheetStore': { useProjectSheetStore: store({}) },
    '@/stores/apiNetworkStore': { useApiNetworkStore: store({}) },
    '@/stores/computerStore': { useComputerAvailability: () => ({ canSend: true }) },
    '@/stores/orgDiscoveryStore': { useOrgDiscoveryStore: store({ dismissedOrgIds: [] }) },
    '@/components/native/DiscoverOrg': moduleOf({ useJoinDiscoverable: () => ({}) }),
    '@/lib/taskSearchRequest': { useTaskSearchRequest: store({ query: null }) },
    '@tanstack/react-query': { useQueryClient: () => ({}) },
    '@/utils/helpers': { INBOX_PROJECT: { id: 'inbox', name: 'Inbox' }, INBOX_PROJECT_ID: 'inbox' },
  };
  const Screen = load(screen, (name) => mocks[name] ?? moduleOf()).default;
  let view!: ReactTestRenderer;
  await act(async () => { view = create(React.createElement(Screen)); });
  // Open the composer from the header's + the way a person would.
  let header!: ReactTestRenderer;
  await act(async () => { header = create(headerRight!()); });
  await act(async () => { header.root.findByType(stub('HeaderGlassButton')).props.onPress(); });
  const column = view.root.findByType(stub('ZStack'));
  const gutter = column.props.modifiers.find((m: any) => m.padding)?.padding.horizontal;
  return { view, column, gutter };
}

const screens = {
  Projects: '../app/(tabs)/(projects)/projects.tsx',
  Milestones: '../app/(tabs)/(dashboard)/milestones.tsx',
  Tasks: '../app/(tabs)/(search)/index.tsx',
  'Due today': '../app/(tabs)/(dashboard)/due-today.tsx',
};

for (const [name, path] of Object.entries(screens)) {
  test(`${name} keeps the list and composer on one column`, async () => {
    // A phone and a narrow Split View tile stay full width; iPad gets 640.
    for (const [width, expected] of [[402, 0], [440, 0], [678, 0], [820, 90], [1366, 363]]) {
      const { column, gutter } = await render(path, width);
      assert.equal(gutter, expected, `gutter at ${width}`);
      assert.equal(column.findAllByType(stub('List')).length, 1);
      assert.equal(column.findAllByType(stub('TaskComposer')).length, 1, 'composer is inside the column');
    }
  });
}

test('the Tasks shortcut tiles are sized to the column, not the window', async () => {
  const tile = async (width: number) =>
    (await render(screens.Tasks, width)).view.root.findByType(stub('JumpRowContent')).props.tileSize;
  assert.equal(await tile(402), 82);
  // Six full tiles need 732pt, more than the 608pt inside the column, so the next one must peek.
  assert.equal(await tile(1366), 82);
});
