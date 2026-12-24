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
function mount({ circleIndex = 3, reducedMotion = false, scheme = 'dark', spring = (to: number) => to } = {}) {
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
    'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
    '@/hooks/useColorScheme': { useColorScheme: () => ({ colorScheme: scheme }) },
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
    const view = backdrop()?.findAll((node) => node.type === ('Animated.View' as any))[0];
    if (!view) return undefined;
    const { colors, locations, start, end, style } = view.findByType('LinearGradient' as any).props;
    // The module runs in its own realm, so copy its values out before comparing them.
    return JSON.parse(JSON.stringify({ ...flat(view.props.style), pointerEvents: view.props.pointerEvents, colors, locations, start, end, fill: flat(style) }));
  };
  const layers = () => (root.root.findByType('Animated.View' as any).children as ReactTestInstance[])
    .map((node) => (node.props.accessibilityLabel === 'Dismiss menu' ? 'backdrop' : String(node.type)));
  const fanOpen = () => root.root.findAll((node) => node.type === ('MenuPanel' as any)).length > 0;
  return { root, open: () => act(() => pill.onTabPress(circleIndex)), backdrop, scrim, layers, fanOpen };
}

const fill = { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 };

test('in dark appearance the open fan dims the screen from the bottom up, clear across the top 20%', () => {
  const bar = mount();
  assert.equal(bar.backdrop(), undefined, 'nothing while the fan is closed');
  bar.open();
  assert.deepEqual(bar.scrim(), {
    ...fill, opacity: 1, pointerEvents: 'none',
    colors: ['rgba(0,0,0,0.74)', 'rgba(0,0,0,0.66)', 'rgba(0,0,0,0.4)', 'rgba(0,0,0,0)'],
    locations: [0, 0.35, 0.6, 0.8],
    // Locations run from the bottom edge up, so 0.8 to the top stays clear.
    start: { x: 0.5, y: 1 }, end: { x: 0.5, y: 0 },
    fill,
  });
  // The scrim fills the window-tall backdrop and sits under the fan and the bar.
  assert.deepEqual(bar.layers(), ['backdrop', 'MenuPanel', 'View']);
});

test('in light appearance the backdrop stays clear and still dismisses the fan', () => {
  const bar = mount({ scheme: 'light' });
  bar.open();
  assert.ok(bar.backdrop(), 'the dismiss backdrop is there');
  assert.equal(bar.scrim(), undefined, 'with nothing drawn on it');
  assert.equal(bar.backdrop().findAll((node) => node.type === ('LinearGradient' as any)).length, 0);
  assert.deepEqual(bar.layers(), ['backdrop', 'MenuPanel', 'View']);
  act(() => bar.backdrop().props.onPress());
  assert.equal(bar.backdrop(), undefined);
  assert.equal(bar.fanOpen(), false);
  bar.open();
  bar.open();
  assert.equal(bar.backdrop(), undefined, 'the More trigger still closes it');
});

test('in dark appearance tapping outside or More closes the fan and its scrim', () => {
  const bar = mount();
  bar.open();
  act(() => bar.backdrop().props.onPress());
  assert.equal(bar.backdrop(), undefined);
  assert.equal(bar.fanOpen(), false);
  bar.open();
  assert.equal(bar.scrim()?.opacity, 1);
  bar.open();
  assert.equal(bar.backdrop(), undefined, 'the More trigger still closes it');
  assert.equal(bar.fanOpen(), false);
});

test('the scrim follows the fan in, and appears at once when motion is reduced', () => {
  const halfway = mount({ spring: () => 0.5 });
  halfway.open();
  assert.equal(halfway.scrim()?.opacity, 0.5);
  const overshoot = mount({ spring: () => 1.2 });
  overshoot.open();
  assert.equal(overshoot.scrim()?.opacity, 1, 'a spring overshoot does not darken it further');
  const reduced = mount({ reducedMotion: true, spring: () => 0.1 });
  reduced.open();
  assert.equal(reduced.scrim()?.opacity, 1);
});

test('a layout with no fan trigger has no backdrop in either appearance', () => {
  for (const scheme of ['dark', 'light']) {
    const bar = mount({ circleIndex: -1, scheme });
    assert.equal(bar.backdrop(), undefined);
    assert.equal(bar.fanOpen(), false);
  }
});
