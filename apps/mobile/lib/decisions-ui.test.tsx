import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer, type ReactTestInstance } from 'react-test-renderer';
import ts from 'typescript';
import * as zustand from 'zustand';
import * as uuid from 'uuidv7';
import * as shared from '@lucidity/shared';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const textOf = (node: ReactTestInstance | string): string => typeof node === 'string' ? node : node.children.map(textOf).join('');

function load(file: string, mocks: Record<string, unknown>): any {
  const output = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const exports: any = {};
  new Function('exports', 'require', output)(exports, (name: string) => {
    assert.ok(name in mocks, `Unexpected dependency: ${name}`);
    return mocks[name];
  });
  return exports;
}

const set = shared.DecisionSetSchema.parse({
  id: '01900000-0000-7000-8000-0000000000bb',
  title: 'Task cleanup',
  groups: [{
    id: 'built', title: 'Already built',
    choices: [{ id: 'keep', label: 'Keep' }, { id: 'close', label: 'Close task', effect: 'complete_task' }],
    items: [1, 2, 3].map(n => ({ id: `t${n}`, title: `Task ${n}`, taskId: `01900000-0000-7000-8000-00000000000${n}`, suggested: 'close',
      reason: 'The code is in.', ...(n === 1 ? { warning: 'Built in part.', comment: 'Shipped.' } : {}) })),
  }],
});

// Production card logic, store and apply with stubbed native views. Layout is not simulated.
async function fixture() {
  const calls: string[] = [];
  const statuses: Record<string, string> = {};
  const native = (name: string) => {
    const Component = (props: any) => React.createElement(name, props, props.label === undefined ? props.children : props.children ?? null);
    Component.displayName = name;
    return Component;
  };
  const store = load('../stores/decisionStore.ts', {
    zustand, '@lucidity/shared': shared,
    'expo-file-system/legacy': { documentDirectory: '/tmp/', readAsStringAsync: async () => { throw new Error('none'); }, writeAsStringAsync: async () => {}, moveAsync: async () => {} },
  });
  const cards = load('../components/native/decisions.tsx', {
    react: React, 'react/jsx-runtime': jsx, '@lucidity/shared': shared,
    'react-native': { useWindowDimensions: () => ({ width: 393, height: 852 }) },
    '@expo/ui/swift-ui': {
      ...Object.fromEntries(['Button', 'Group', 'HStack', 'Image', 'Menu', 'ProgressView', 'ScrollView', 'Spacer', 'Text', 'VStack', 'ZStack'].map(name => [name, native(name)])),
      BottomSheet: (props: any) => props.isPresented ? React.createElement('Sheet', null, props.children) : null,
    },
    '@/lib/ui/modifiers': { shapes: { rectangle: () => 'rectangle', circle: () => 'circle' }, ...Object.fromEntries(
      ['accessibilityIdentifier', 'accessibilityLabel', 'buttonStyle', 'contentShape', 'controlSize', 'disabled', 'fixedSize', 'font', 'foregroundStyle', 'frame',
        'glassEffect', 'lineLimit', 'multilineTextAlignment', 'onGeometryChange', 'padding', 'presentationDetents', 'presentationDragIndicator'].map(name => [name, (value: any) => ({ [name]: value })])) },
    '@tanstack/react-query': { useQuery: () => ({ data: undefined, isPending: false, isError: false, refetch() {} }), useQueryClient: () => ({ invalidateQueries: async () => {} }) },
    uuidv7: uuid,
    '@/api/tasks': { tasksApi: {
      get: async (id: string) => ({ status: statuses[id] ?? 'blocked' }),
      complete: async (id: string, state: string) => { statuses[id] = state; calls.push(`${state}:${id.slice(-1)}`); },
      update: async (id: string, { status }: { status: string }) => { statuses[id] = status; calls.push(`${status}:${id.slice(-1)}`); },
    } },
    '@/api/comments': { commentsApi: {
      create: async (id: string, content: string, _id: string, _reply: undefined, invoke: boolean) => {
        assert.equal(invoke, false, 'a reason never starts agent work');
        calls.push(`comment:${id.slice(-1)}:${content}`);
      },
      list: async () => [],
    } },
    '@/stores/decisionStore': store,
    '@/stores/sheetStore': { useSheetStore: { getState: () => ({ openSheet() {} }) } },
  });
  await store.useDecisionStore.getState().activate('account');
  let composer!: ReturnType<typeof cards.useDecisionComposer>;
  const drafts: string[] = [];
  const reveals: string[] = [];
  const onOpen = () => { reveals.push('composer shown'); };
  const composerRef = { current: { setText: (text: string) => drafts.push(text), focus: () => { reveals.push('composer focused'); }, dismissKeyboard: () => { reveals.push('keyboard down'); } } };
  function Chat({ keyboardUp }: { keyboardUp: boolean }) {
    composer = cards.useDecisionComposer('chat-1', [set]);
    return <cards.DecisionProvider conversation="chat-1" sets={[set]} composerRef={composerRef} onOpen={onOpen}>
      <cards.DecisionSummary sets={[set]} scheme="dark" />
      <cards.DecisionDock scheme="dark" keyboardUp={keyboardUp} />
      <cards.DecisionSheets scheme="dark" composerRef={composerRef} />
    </cards.DecisionProvider>;
  }
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(<Chat keyboardUp={false} />); });
  const identified = (id: string) => tree.root.findAll(node => node.type === ('Button' as any) && (node.props.modifiers ?? []).some((m: any) => m?.accessibilityIdentifier === id));
  const press = async (idOrLabel: string) => {
    const found = identified(idOrLabel)[0] ?? tree.root.findAllByType('Button' as any).find(node => node.props.label === idOrLabel);
    assert.ok(found, `Missing ${idOrLabel}`);
    await act(async () => { found.props.onPress(); });
  };
  const pressLabelled = async (label: string) => {
    const found = tree.root.findAll(node => node.type === ('Button' as any) && (node.props.modifiers ?? []).some((m: any) => m?.accessibilityLabel === label))[0];
    assert.ok(found, `Missing ${label}`);
    await act(async () => { found.props.onPress(); });
  };
  return {
    calls, drafts, press, pressLabelled, identified,
    composer: () => composer,
    reveals,
    text: () => tree.root.findAllByType('Text' as any).map(textOf),
    modifiersOf: (text: string, at = 0) => Object.assign({}, ...tree.root.findAllByType('Text' as any).filter(node => textOf(node) === text).at(at)!.props.modifiers) as Record<string, unknown>,
    keyboard: async (up: boolean) => { await act(async () => { tree.update(<Chat keyboardUp={up} />); }); },
    saved: () => store.useDecisionStore.getState().saved[set.id]!,
    async dispose() { await act(async () => tree.unmount()); },
  };
}

test('cards mark one at a time, change nothing until Apply, then apply only what was marked to close', async () => {
  const f = await fixture();
  try {
    assert.ok(!f.text().includes('Task 1'), 'the card waits for its button');
    await f.press('decisions-open-built');
    assert.ok(f.text().includes('Already built · 1 of 3'));
    assert.ok(f.text().includes('Built in part.'), 'what is missing is on the card');

    await f.press('decisions-close');
    await f.press('decisions-skip');
    assert.ok(f.text().includes('Already built · 3 of 3'));
    await f.press('decisions-keep');
    assert.ok(f.text().includes('No task has changed yet'));
    assert.ok(f.text().includes('Comment: Shipped.'), 'what will be posted is shown first');
    assert.deepEqual(f.calls, [], 'marking never touches a task');

    await f.press('decisions-apply');
    assert.deepEqual(f.calls, ['comment:1:Shipped.', 'completed:1']);
    assert.deepEqual(f.saved().state.applied, ['built/t1']);

    await f.press('Undo the last 1');
    assert.deepEqual(f.calls.slice(-2), ['pending:1', 'blocked:1'], 'Undo puts back the status it had');
    assert.deepEqual(f.saved().state.applied, []);
  } finally { await f.dispose(); }
});

test('a typed question tucks the card away and says what it is about', async () => {
  const f = await fixture();
  try {
    assert.equal(f.composer().cardOpen, false);
    assert.equal(f.composer().prepare('hello'), 'hello');
    await f.press('decisions-open-built');
    assert.equal(f.composer().placeholder, 'Ask about Task 1…');

    await f.keyboard(true);
    assert.equal(f.identified('decisions-close').length, 0, 'the card steps aside for the keyboard');
    let sent = '';
    await act(async () => { sent = f.composer().prepare('Why?'); });
    assert.equal(sent, 'About “Task 1”:\nWhy?');
    await f.keyboard(false);
    assert.equal(f.identified('decisions-close').length, 0);
    await f.press('decisions-resume');
    assert.equal(f.identified('decisions-close').length, 1);
  } finally { await f.dispose(); }
});

test('the list arrives unmarked and marks only the rows the person picks', async () => {
  const f = await fixture();
  try {
    await f.press('decisions-open-built');
    await f.pressLabelled('List all items');
    assert.ok(f.text().includes('0 of 3 marked · 3 left'), 'a suggestion is never a tick');
    await f.pressLabelled('Close task: Task 2');
    assert.ok(f.text().includes('1 of 3 marked · 2 left'));
    assert.deepEqual(f.saved().state.marks, { 'built/t2': 'close' });
    await f.pressLabelled('Unmark: Task 2');
    assert.deepEqual(f.saved().state.marks, {});
    assert.deepEqual(f.calls, []);
  } finally { await f.dispose(); }
});

test('opening a card drops the keyboard and puts the composer it docks on back on screen', async () => {
  const f = await fixture();
  try {
    assert.deepEqual(f.reveals, []);
    await f.press('decisions-open-built');
    assert.deepEqual(f.reveals, ['keyboard down', 'composer shown']);
    await f.press('decisions-keep');
    assert.equal(f.reveals.length, 2, 'marking leaves the composer and keyboard alone');
  } finally { await f.dispose(); }
});

test('the card shows its text whole and offers a way to ask about it', async () => {
  const f = await fixture();
  try {
    await f.press('decisions-open-built');
    for (const text of ['Task 1', 'Suggested: close task. The code is in.', 'Built in part.']) {
      assert.ok(!('lineLimit' in f.modifiersOf(text)), `${text} is not cut off`);
      assert.ok('fixedSize' in f.modifiersOf(text), `${text} keeps its full height`);
    }

    f.reveals.length = 0;
    await f.press('decisions-ask');
    assert.deepEqual(f.reveals, ['composer focused']);
    await f.keyboard(true);
    assert.ok(f.text().includes('Asking about'));
    assert.ok(f.text().includes('Task 1'), 'the question stays in view while typing');

    await act(async () => { f.composer().prepare('What does this mean?'); });
    assert.ok(f.text().includes('0 marked · 3 left'));
    // The summary card names the group first, so the bar's copy is the last one.
    assert.equal(f.modifiersOf('Already built', -1).lineLimit, 3, 'the tucked bar has room for its name');
    f.reveals.length = 0;
    await f.press('decisions-resume');
    assert.deepEqual(f.reveals, ['keyboard down'], 'Resume would otherwise leave the card behind the keyboard');
  } finally { await f.dispose(); }
});

test('choice labels can wrap, and Undo shows only once there is something to undo', async () => {
  const f = await fixture();
  try {
    await f.press('decisions-open-built');
    assert.equal(f.modifiersOf('Close task').lineLimit, 2, 'a long label wraps instead of being cut off');
    assert.equal(f.identified('decisions-undo').length, 0);

    await f.press('decisions-close');
    assert.ok(f.text().includes('Already built · 2 of 3'));
    await f.press('decisions-undo');
    assert.ok(f.text().includes('Already built · 1 of 3'));
    assert.deepEqual(f.saved().state.marks, {});
    assert.equal(f.identified('decisions-undo').length, 0);
  } finally { await f.dispose(); }
});
