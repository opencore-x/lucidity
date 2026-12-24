import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { act, create, type ReactTestInstance } from 'react-test-renderer';
import ts from 'typescript';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const code = ts.transpileModule(
  readFileSync(new URL('../components/tabbar/LucidTabBar.tsx', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }
).outputText;

// Every builder method returns the builder, so the bar's gesture chains construct as written.
const builder: any = new Proxy(() => builder, { get: () => () => builder });

// Mount the production bar with its children stubbed. The spring jumps straight to `spring(to)`,
// so a test can hold the fan part-way open.
function mount({ circleIndex = 3, reducedMotion = false, spring = (to: number) => to } = {}) {
  let pill: any;
  const shared = (value: number) => ({ get: () => value, set: (next: number) => { value = next; } });
  const modules: Record<string, unknown> = {
    react: React,
    'react/jsx-runtime': jsxRuntime,
    'react-native': {
      BackHandler: { addEventListener: () => ({ remove() {} }) },
      Pressable: 'Pressable',
      View: 'View',
      StyleSheet: { create: (styles: object) => styles, absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 } },
    },
    'react-native-gesture-handler': { Gesture: builder },
    'react-native-reanimated': {
      __esModule: true,
      default: { View: 'Animated.View' },
      cancelAnimation() {},
      interpolate: (value: number, [a, b]: number[], [from, to]: number[]) =>
        from + (to - from) * Math.min(1, Math.max(0, (value - a) / (b - a))),
      useAnimatedStyle: (style: () => object) => style(),
      useReducedMotion: () => reducedMotion,
      useSharedValue: (value: number) => React.useRef(shared(value)).current,
      withSpring: spring,
      withTiming: (to: number) => to,
    },
    'react-native-worklets': { scheduleOnRN() {} },
    'lucide-react-native': { ChevronUp: 'ChevronUp' },
    '@/hooks/useTabSlots': {
      useTabSlots: () => ({
        destinations: [{ key: 'dash', label: 'Dash', icon: 'Dash' }, { key: 'code', label: 'Code', icon: 'Code' }],
        overflow: [{ key: 'today', label: 'Today', icon: 'Today' }],
        geometry: { circleIndex, centerXs: [20, 60, 100, 140], pillWidth: 300, slotCount: 4, starts: [0, 40, 80, 120], triggerReservedWidth: 40 },
      }),
    },
    './navigation': { findDestination: () => -1, tabPath: () => '/code', useDestinationNavigator: () => () => {} },
    '@/stores/tabBarStore': {
      tabBarHiddenDuringScroll: () => false,
      useTabBarStore: Object.assign((select: (state: object) => unknown) => select({}), { getState: () => ({ setHidden() {} }) }),
    },
    './GlassMaterial': { __esModule: true, default: 'GlassMaterial' },
    './MenuPanel': { __esModule: true, default: 'MenuPanel' },
    './TabBarPill': { __esModule: true, default: (props: any) => { pill = props; return React.createElement('TabBarPill'); } },
    './LucidCapsule': { LucidCapsule: 'LucidCapsule' },
    './haptics': { selectionTick() {} },
    './theme': new Proxy({}, { get: () => 10 }),
    './barGeometry': {
      MENU_DRAG_THRESHOLD: -50, TABS_START: 10, TAB_BAR_BOTTOM_PADDING: 10, BAR_SAFE_AREA_OVERLAP: 0,
      useBarMetrics: () => ({ backdropHeight: 874 }),
    },
  };
  const exports: any = {};
  runInNewContext(code, {
    exports,
    requestAnimationFrame: (callback: () => void) => setTimeout(callback, 0),
    cancelAnimationFrame: clearTimeout,
    require: (name: string) => {
      if (!(name in modules)) throw Error(`Unmocked import ${name}`);
      return modules[name];
    },
  });
  let root!: ReturnType<typeof create>;
  act(() => {
    root = create(React.createElement(exports.LucidTabBar, {
      state: { key: 'tabs', index: 1, routes: [{ key: 'dash', name: '(dashboard)' }, { key: 'code', name: '(code)' }] },
      navigation: {},
      insets: { bottom: 34 },
      showLucid: true,
      onLucidPress() {},
    }));
  });
  const backdrop = () => root.root.findAll((node) => node.props.accessibilityLabel === 'Dismiss menu')[0];
  const flat = (style: unknown): Record<string, unknown> =>
    Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : (style as Record<string, unknown>) ?? {};
  const scrim = (): Record<string, unknown> | undefined => {
    const view = backdrop()?.findByType('Animated.View' as any) as ReactTestInstance | undefined;
    return view && { ...flat(view.props.style), pointerEvents: view.props.pointerEvents };
  };
  const layers = () => (root.root.findByType('Animated.View' as any).children as ReactTestInstance[])
    .map((node) => (node.props.accessibilityLabel === 'Dismiss menu' ? 'scrim' : String(node.type)));
  return { root, open: () => act(() => pill.onTabPress(circleIndex)), backdrop, scrim, layers, MENU_SCRIM_OPACITY: exports.MENU_SCRIM_OPACITY };
}

test('the open fan dims the screen behind it and draws the fan and bar above the scrim', () => {
  const bar = mount();
  assert.equal(bar.backdrop(), undefined, 'no scrim while the fan is closed');
  bar.open();
  assert.equal(bar.MENU_SCRIM_OPACITY, 0.45);
  assert.deepEqual(bar.scrim(), {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#000', opacity: 0.45, pointerEvents: 'none',
  });
  // The scrim covers the whole backdrop, which spans the window, and sits under the fan and the bar.
  assert.deepEqual(bar.layers(), ['scrim', 'MenuPanel', 'View']);
  assert.equal(bar.root.root.findByType('MenuPanel' as any).parent?.type, 'Animated.View');
});

test('tapping the scrim closes the fan and removes it', () => {
  const bar = mount();
  bar.open();
  act(() => bar.backdrop().props.onPress());
  assert.equal(bar.backdrop(), undefined);
  assert.equal(bar.root.root.findAll((node) => node.type === ('MenuPanel' as any)).length, 0);
  // The trigger opens it again.
  bar.open();
  assert.equal(bar.scrim()?.opacity, 0.45);
  bar.open();
  assert.equal(bar.backdrop(), undefined, 'the More trigger still closes it');
});

test('the scrim follows the fan in, and appears at once when motion is reduced', () => {
  assert.equal(mount({ spring: () => 0.5 }).scrim(), undefined);
  const halfway = mount({ spring: () => 0.5 });
  halfway.open();
  assert.equal(halfway.scrim()?.opacity, 0.225);
  const overshoot = mount({ spring: () => 1.2 });
  overshoot.open();
  assert.equal(overshoot.scrim()?.opacity, 0.45, 'a spring overshoot does not darken it further');
  const reduced = mount({ reducedMotion: true, spring: () => 0.1 });
  reduced.open();
  assert.equal(reduced.scrim()?.opacity, 0.45);
});

test('a layout with no fan trigger has no scrim', () => {
  const bar = mount({ circleIndex: -1 });
  assert.equal(bar.backdrop(), undefined);
  assert.equal(bar.root.root.findAll((node) => node.type === ('MenuPanel' as any)).length, 0);
});
