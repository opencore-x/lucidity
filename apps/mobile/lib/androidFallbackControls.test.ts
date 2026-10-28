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
const code = ts.transpileModule(
  readFileSync(new URL('../shims/swift-ui/index.tsx', import.meta.url), 'utf8'),
  {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
    },
  },
).outputText;
const exports: any = {};
const modifiers: any = {};
runInNewContext(
  ts.transpileModule(
    readFileSync(new URL('../shims/swift-ui/modifiers.ts', import.meta.url), 'utf8'),
    {
      compilerOptions: { module: ts.ModuleKind.CommonJS },
    },
  ).outputText,
  { exports: modifiers, require: () => ({ PS_TO_RN_FAMILY: {}, TEXT_STYLE_SIZE: {}, WEIGHT: {} }) },
);
const primitives = Object.fromEntries(
  [
    'ActivityIndicator',
    'Image',
    'Modal',
    'Pressable',
    'ScrollView',
    'Switch',
    'Text',
    'TextInput',
    'View',
  ].map((name) => [name, name]),
);
const mocks: Record<string, any> = {
  'react-native': {
    ...primitives,
    StyleSheet: { create: (styles: any) => styles, hairlineWidth: 1 },
  },
  '@/lib/icons/sfToLucide': { SfIcon: 'Icon' },
  '@/hooks/useColorScheme': { useColorScheme: () => ({ colorScheme: 'light' }) },
  '@/lib/colorContrast': {},
  './modifiers': modifiers,
  './state': {},
  './tokens': { SURFACES: { light: {} } },
};
runInNewContext(code, {
  exports,
  require(name: string) {
    if (name === 'react' || name === 'react/jsx-runtime') return require(name);
    if (name in mocks) return mocks[name];
    throw new Error(`Unmocked import ${name}`);
  },
});
const { Picker, Menu, Button, Text, SwipeActions } = exports;
const option = (index: number) =>
  React.createElement(
    Text,
    { key: index, modifiers: [{ $type: 'tag', tag: `p${index}` }] },
    `Project ${index}`,
  );

test('Android menu picker exposes all tagged choices in a scrollable sheet and respects disabled state', async () => {
  const selected: string[] = [];
  const props = {
    label: 'Project',
    selection: 'p0',
    onSelectionChange: (value: string) => selected.push(value),
    modifiers: [{ $type: 'pickerStyle', style: 'menu' }],
  };
  let root: any;
  await act(async () => {
    root = create(
      React.createElement(
        Picker,
        props,
        Array.from({ length: 30 }, (_, i) => option(i)),
      ),
    );
  });
  const trigger = () =>
    root.root
      .findAllByType('Pressable')
      .find((node: any) => node.props.accessibilityLabel === 'Project: Project 0');
  await act(async () => trigger().props.onPress());
  assert.equal(root.root.findByType('Modal').props.visible, true);
  const choices = root.root.findByType('ScrollView').findAllByType('Pressable');
  assert.equal(choices.length, 30);
  await act(async () => choices[29].props.onPress());
  assert.deepEqual(selected, ['p29']);
  assert.equal(root.root.findByType('Modal').props.visible, false);
  await act(async () =>
    root.update(
      React.createElement(
        Picker,
        { ...props, modifiers: [...props.modifiers, { $type: 'disabled', disabled: true }] },
        option(0),
      ),
    ),
  );
  assert.equal(trigger().props.disabled, true);
  await act(async () => root.unmount());
});

test('Android segmented pickers and menu actions cannot invoke disabled choices', async () => {
  let writes = 0;
  let root: any;
  await act(async () => {
    root = create(
      React.createElement(
        Picker,
        {
          selection: 'p0',
          modifiers: [{ $type: 'disabled', disabled: true }],
          onSelectionChange: () => writes++,
        },
        option(0),
      ),
    );
  });
  const radio = root.root.findByType('Pressable');
  assert.equal(radio.props.disabled, true);
  await act(async () => radio.props.onPress());
  assert.equal(writes, 0);
  await act(async () =>
    root.update(
      React.createElement(
        Menu,
        { label: 'Actions' },
        React.createElement(Button, {
          label: 'Save',
          modifiers: [{ $type: 'disabled', disabled: true }],
          onPress: () => writes++,
        }),
      ),
    ),
  );
  const action = root.root.findByType('ScrollView').findByType('Pressable');
  assert.equal(action.props.disabled, true);
  await act(async () => action.props.onPress());
  assert.equal(writes, 0);
  await act(async () => root.unmount());
});


test('Android fallback row actions retain the correct row callback and disabled state', async () => {
  const writes: string[] = [];
  let root: any;
  await act(async () => { root = create(React.createElement(SwipeActions, {},
    React.createElement(Text, {}, 'Project B'),
    React.createElement(SwipeActions.Actions, {},
      React.createElement(Button, { label: 'Edit', onPress: () => writes.push('edit-B') }),
      React.createElement(Button, { label: 'Delete', role: 'destructive', modifiers: [{ $type: 'disabled', disabled: true }], onPress: () => writes.push('delete-B') })))); });
  const trigger = root.root.findAllByType('Pressable').find((node: any) => node.props.accessibilityLabel === 'Row actions');
  await act(async () => trigger.props.onPress());
  assert.equal(root.root.findByType('Modal').props.visible, true);
  const actions = root.root.findByType('ScrollView').findAllByType('Pressable');
  assert.equal(actions[1].props.disabled, true);
  await act(async () => actions[0].props.onPress());
  assert.deepEqual(writes, ['edit-B']);
  assert.equal(root.root.findByType('Modal').props.visible, false);
  await act(async () => root.unmount());
});
