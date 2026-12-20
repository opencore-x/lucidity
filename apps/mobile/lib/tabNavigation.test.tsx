import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const require = createRequire(import.meta.url);
const core = require('expo-router/build/react-navigation/core');
const { TabRouter, StackRouter } = require('expo-router/build/react-navigation/routers');
const { BaseNavigationContainer, createNavigatorFactory, useNavigationBuilder } = core;
const { Screen } = createNavigatorFactory(() => null)();
const destinations = [
  { key: 'dash', route: '(dashboard)' },
  { key: 'code', route: '(code)' },
  { key: 'search', route: '(search)' },
  { key: 'notes', href: '/notes' },
  { key: 'today', href: '/today' },
  { key: 'milestones', href: '/milestones' },
];

const code = ts.transpileModule(
  readFileSync(new URL('../components/tabbar/navigation.ts', import.meta.url), 'utf8'),
  {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }
).outputText;

// Mount Expo's tab and stack navigators without native screens. The hook runs
// on the tab navigator, just like the shared pill and rail.
async function fixture(first = 'index', index = 1, fromParams = false) {
  let keyboard = true;
  let closed = 0;
  let prevent = false;
  const frame: (() => void)[] = [];
  const ref = core.createNavigationContainerRef();
  let press: (destination: object) => void;
  let selected: string;
  const api: any = {};
  const modules: Record<string, unknown> = {
    react: React,
    'react-native': {
      Keyboard: {
        dismiss: () => {
          keyboard = false;
        },
      },
    },
    'expo-router/react-navigation': core,
    'expo-router': { usePathname: () => '/notes', useRouter: () => ({}) },
  };
  runInNewContext(code, { exports: api, require: (name: string) => modules[name] });

  function Page() {
    return null;
  }
  function Stack({ route, navigation }: any) {
    const screens =
      route.name === '(dashboard)'
        ? ['index', 'notes', 'today', 'milestones']
        : ['index', 'detail'];
    const { state, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, {
      initialRouteName: 'index',
      children: screens.map((name) => <Screen key={name} name={name} component={Page} />),
    });
    // Native Stack defers the default pop until after tabPress listeners run.
    React.useEffect(
      () =>
        navigation.addListener('tabPress', (event: any) => {
          if (state.index > 0 && navigation.isFocused())
            frame.push(() => {
              if (!event.defaultPrevented)
                navigation.dispatch({ type: 'POP_TO_TOP', target: state.key });
            });
        }),
      [navigation, state]
    );
    return (
      <NavigationContent>{descriptors[state.routes[state.index].key].render()}</NavigationContent>
    );
  }
  function Tabs() {
    const { state, navigation, descriptors, NavigationContent } = useNavigationBuilder(TabRouter, {
      initialRouteName: '(code)',
      children: destinations
        .filter((d) => d.route)
        .map((d) => (
          <Screen
            key={d.key}
            name={d.route}
            component={Stack}
            listeners={{
              tabPress: (e: any) => {
                if (prevent) e.preventDefault();
              },
            }}
          />
        )),
    });
    press = api.useDestinationNavigator({ navigation, onBeforeNavigate: () => closed++ });
    selected =
      destinations[
        api.findDestination(api.tabPath(state), state.routes[state.index].name, destinations)
      ]?.key;
    return (
      <NavigationContent>
        {state.routes.map((r: any) => descriptors[r.key].render())}
      </NavigationContent>
    );
  }
  const initialState = {
    index,
    routes: [
      fromParams
        ? { name: '(dashboard)', params: { screen: first } }
        : { name: '(dashboard)', state: { routes: [{ name: first }] } },
      { name: '(code)', state: { routes: [{ name: 'index', params: { draft: 'keep' } }] } },
      { name: '(search)', state: { routes: [{ name: 'index' }, { name: 'detail' }] } },
    ],
  };
  let root: ReturnType<typeof create>;
  await act(async () => {
    root = create(
      <BaseNavigationContainer ref={ref} initialState={initialState}>
        <Tabs />
      </BaseNavigationContainer>
    );
  });
  return {
    async tap(...keys: string[]) {
      await act(async () => {
        for (const key of keys) press(destinations.find((d) => d.key === key)!);
      });
      await act(async () => {
        for (const callback of frame.splice(0)) callback();
      });
    },
    stack: (index = ref.getRootState().index) => ref.getRootState().routes[index].state,
    get selected() {
      return selected;
    },
    get keyboard() {
      return keyboard;
    },
    get closed() {
      return closed;
    },
    block: () => {
      prevent = true;
    },
    dispose: () => act(async () => root.unmount()),
  };
}

test('Dash leaves a Notes-only stack from Code and on repeated taps', async (t) => {
  const f = await fixture('notes');
  t.after(f.dispose);
  const code = f.stack();
  await f.tap('dash');
  assert.equal(f.stack().routes[f.stack().index].name, 'index');
  assert.equal(f.selected, 'dash');
  assert.equal(f.keyboard, false);
  await f.tap('dash', 'dash');
  assert.equal(f.stack().routes.length, 1);
  await f.tap('code');
  assert.deepEqual(f.stack(), code);
  assert.equal(f.selected, 'code');
});

test('Dash targets its existing index on the first switch back, keeping the other stacks', async (t) => {
  const f = await fixture();
  t.after(f.dispose);
  const dashboard = f.stack(0).routes[0];
  await f.tap('notes');
  assert.equal(f.stack().routes.at(-1).name, 'notes');
  assert.equal(f.selected, 'notes');
  await f.tap('code');
  assert.equal(f.selected, 'code');
  await f.tap('dash');
  assert.equal(f.selected, 'dash');
  assert.equal(f.stack().routes.length, 1);
  assert.equal(f.stack().routes[0].key, dashboard.key);
});

test('rapid and repeated presses keep the last selection without duplicates', async (t) => {
  const f = await fixture();
  t.after(f.dispose);
  for (const key of ['notes', 'today', 'milestones']) {
    await f.tap(key, 'dash', key);
    assert.equal(f.selected, key);
    await f.tap(key);
    await f.tap(key);
    assert.deepEqual(
      Array.from(f.stack().routes, (r: any) => r.name),
      ['index', key]
    );
    await f.tap('dash', key, 'dash');
    assert.equal(f.selected, 'dash');
    assert.equal(f.stack().routes.length, 1);
  }
  await f.tap('notes');
  await f.tap('dash', 'today');
  assert.equal(f.selected, 'today');
  assert.equal(f.stack().routes.at(-1).name, 'today');
  await f.tap('code', 'search', 'code');
  assert.equal(f.selected, 'code');
});

test('prevented tab presses still close the menu without dismissing the keyboard', async (t) => {
  const f = await fixture('notes');
  t.after(f.dispose);
  f.block();
  await f.tap('dash');
  assert.equal(f.closed, 1);
  assert.equal(f.selected, 'code');
  assert.equal(f.keyboard, true);
});

test('reselecting Dash replaces a lone child and switching to Tasks preserves its detail until reselected', async (t) => {
  const f = await fixture('notes', 0);
  t.after(f.dispose);
  assert.equal(f.selected, 'notes');
  await f.tap('dash');
  assert.equal(f.stack().routes[0].name, 'index');
  assert.equal(f.selected, 'dash');
  await f.tap('search');
  assert.equal(f.stack().routes.at(-1).name, 'detail');
  await f.tap('search');
  assert.equal(f.stack().routes.length, 1);
  assert.equal(f.selected, 'search');
});

test('a direct Notes link without a mounted child state also has a way home', async (t) => {
  const f = await fixture('notes', 0, true);
  t.after(f.dispose);
  assert.equal(f.selected, 'notes');
  await f.tap('dash');
  assert.equal(f.selected, 'dash');
  assert.deepEqual(
    Array.from(f.stack().routes, (r: any) => r.name),
    ['index']
  );
});
