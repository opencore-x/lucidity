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

const taskId = (n: number) => `01900000-0000-7000-8000-00000000000${n}`;
const cleanup = shared.DecisionSetSchema.parse({
  id: '01900000-0000-7000-8000-0000000000bb',
  title: 'Task cleanup',
  groups: [{
    id: 'built', title: 'Already built',
    choices: [{ id: 'keep', label: 'Keep open' }, { id: 'close', label: 'Close task', effect: 'complete_task' }],
    items: [1, 2, 3].map(n => ({ id: `t${n}`, title: `Task ${n}`, taskId: taskId(n), suggested: 'close',
      reason: 'The code is in.', ...(n === 1 ? { warning: 'Built in part.', comment: 'Shipped.' } : {}) })),
  }, {
    id: 'calls', title: 'Your call',
    choices: [{ id: 'no', label: 'No' }, { id: 'yes', label: 'Yes' }],
    items: [{ id: 'q1', title: 'Allow symlinks in notes?' }],
  }],
});
const sizes = shared.DecisionSetSchema.parse({
  id: '01900000-0000-7000-8000-0000000000dd',
  title: 'Sizes',
  groups: [{ id: 'size', title: 'Size', choices: [{ id: 's', label: 'Small' }, { id: 'm', label: 'Medium' }, { id: 'l', label: 'Large' }],
    items: [{ id: 'a', title: 'Which size?' }] }],
});

const SYMBOL_VIEWS = ['Button', 'Divider', 'Group', 'HStack', 'Image', 'ProgressView', 'RoundedRectangle', 'ScrollView', 'Spacer', 'Text', 'VStack', 'ZStack'];
const MODIFIERS = ['accessibilityIdentifier', 'accessibilityLabel', 'buttonBorderShape', 'buttonStyle', 'contentShape', 'disabled', 'fixedSize', 'font',
  'foregroundStyle', 'frame', 'glassEffect', 'lineLimit', 'minimumScaleFactor', 'multilineTextAlignment', 'onGeometryChange', 'padding', 'presentationDetents',
  'presentationDragIndicator', 'tint'];

// Production card logic, store and apply with stubbed native views. Layout is not simulated.
async function fixture(set: shared.DecisionSet = cleanup) {
  const calls: string[] = [];
  const submitted: string[] = [];
  const reveals: string[] = [];
  const statuses: Record<string, string> = {};
  const files = new Map<string, string>();
  const server = { failing: new Set<string>(), hold: undefined as Promise<void> | undefined, blocked: undefined as string | undefined };
  const native = (name: string) => {
    const Component = (props: any) => React.createElement(name, props, props.children);
    Component.displayName = name;
    return Component;
  };
  const fileSystem = {
    documentDirectory: '/tmp/',
    readAsStringAsync: async (path: string) => { const found = files.get(path); if (found === undefined) throw new Error('none'); return found; },
    writeAsStringAsync: async (path: string, value: string) => { files.set(path, value); },
    moveAsync: async ({ from, to }: { from: string; to: string }) => { files.set(to, files.get(from)!); files.delete(from); },
  };
  const loadStore = () => load('../stores/decisionStore.ts', { zustand, '@lucidity/shared': shared, 'expo-file-system/legacy': fileSystem });
  const store = loadStore();
  const cards = load('../components/native/decisions.tsx', {
    react: React, 'react/jsx-runtime': jsx, '@lucidity/shared': shared,
    'react-native': { useWindowDimensions: () => ({ width: 393, height: 852 }) },
    '@expo/ui/swift-ui': {
      ...Object.fromEntries(SYMBOL_VIEWS.map(name => [name, native(name)])),
      BottomSheet: (props: any) => props.isPresented ? React.createElement('Sheet', null, props.children) : null,
    },
    '@/lib/ui/modifiers': { shapes: { rectangle: () => 'rectangle' }, ...Object.fromEntries(MODIFIERS.map(name => [name, (value: any) => ({ [name]: value })])) },
    '@tanstack/react-query': { useQuery: () => ({ data: undefined, isPending: false, isError: false, refetch() {} }), useQueryClient: () => ({ invalidateQueries: async () => {} }) },
    uuidv7: uuid,
    '@/api/tasks': { tasksApi: {
      get: async (id: string) => ({ status: statuses[id] ?? 'blocked' }),
      complete: async (id: string, state: string) => {
        await server.hold;
        if (server.failing.has(id.slice(-1))) throw new Error('The server did not answer.');
        statuses[id] = state;
        calls.push(`${state}:${id.slice(-1)}`);
      },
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
    './lucidChatShared': { ACCENT: 'accent' },
  });
  await store.useDecisionStore.getState().activate('account');
  let composer!: ReturnType<typeof cards.useDecisionComposer>;
  const composerRef = { current: { dismissKeyboard: () => { reveals.push('keyboard down'); } } };
  const onOpen = () => { reveals.push('composer shown'); };
  const onSubmit = (text: string) => { submitted.push(text); };
  const ready = async () => server.blocked;
  function Chat({ keyboardUp }: { keyboardUp: boolean }) {
    composer = cards.useDecisionComposer('chat-1', [set]);
    return <cards.DecisionProvider conversation="chat-1" sets={[set]} composerRef={composerRef} onOpen={onOpen} onSubmit={onSubmit} ready={ready}>
      <cards.DecisionSummary sets={[set]} scheme="dark" />
      <cards.DecisionDock scheme="dark" keyboardUp={keyboardUp} />
      <cards.DecisionDetails scheme="dark" />
    </cards.DecisionProvider>;
  }
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(<Chat keyboardUp={false} />); });
  const buttons = (id: string) => tree.root.findAll(node => node.type === ('Button' as any) && (node.props.modifiers ?? []).some((m: any) => m?.accessibilityIdentifier === id));
  const button = (id: string) => {
    const found = buttons(id)[0];
    assert.ok(found, `Missing ${id}`);
    return found;
  };
  const merged = (node: ReactTestInstance) => Object.assign({}, ...node.props.modifiers) as Record<string, any>;
  const texts = (within: ReactTestInstance = tree.root) => within.findAll(node => node.type === ('Text' as any));
  return {
    calls, submitted, reveals, server, button,
    has: (id: string) => buttons(id).length > 0,
    modifiers: (id: string) => merged(button(id)),
    press: async (id: string) => {
      assert.ok(!merged(button(id)).disabled, `${id} is disabled`);
      await act(async () => { button(id).props.onPress(); });
    },
    text: () => texts().map(textOf),
    textModifiers: (value: string, within?: string) => {
      const found = texts(within ? button(within) : undefined).find(node => textOf(node) === value);
      assert.ok(found, `Missing text ${value}`);
      return merged(found);
    },
    label: (id: string) => texts(button(id)).map(textOf).join(' '),
    keyboard: async (up: boolean) => { await act(async () => { tree.update(<Chat keyboardUp={up} />); }); },
    composer: () => composer,
    send: async (text: string) => {
      let sent = '';
      await act(async () => { sent = composer.prepare(text); });
      return sent;
    },
    saved: () => store.useDecisionStore.getState().saved[set.id]!,
    reloaded: async () => {
      await new Promise(resolve => setImmediate(resolve));
      const next = loadStore();
      await next.useDecisionStore.getState().activate('account');
      return next.useDecisionStore.getState().saved[set.id];
    },
    async dispose() { await act(async () => tree.unmount()); },
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
const OPEN = `decisions-open-${cleanup.id}`;
const REOPEN = `decisions-reopen-${cleanup.id}`;
const choose = (f: Fixture, id: string) => f.press(`decisions-choice-${id}`);

test('the reply asks once and opens one numbered run of questions', async () => {
  const f = await fixture();
  try {
    assert.ok(f.text().includes('4 questions for you'));
    assert.ok(f.text().includes('Nothing changes until you send your answers.'));
    assert.equal(f.label(OPEN), 'Answer');
    assert.ok(!f.has('decisions-position'), 'the card waits for its button');

    await f.press(OPEN);
    assert.deepEqual(f.reveals, ['keyboard down', 'composer shown']);
    assert.equal(f.label('decisions-position'), '1 of 4');
    assert.ok(!f.has('decisions-previous'), 'no way back from the first');
    assert.ok(f.has('decisions-info'));
    for (const text of ['Task 1', 'The code is in.', 'Built in part.']) {
      assert.ok(!('lineLimit' in f.textModifiers(text)), `${text} is not cut off`);
      assert.ok('fixedSize' in f.textModifiers(text), `${text} keeps its full height`);
    }
    assert.ok(!f.text().some(text => /Suggested|Marked|Already built/.test(text)));
    assert.equal(f.modifiers('decisions-choice-close').buttonStyle, 'glassProminent', 'the suggestion stands out');
    assert.equal(f.modifiers('decisions-choice-keep').buttonStyle, 'glass');
    assert.equal(f.modifiers('decisions-choice-skip').buttonStyle, 'glass');

    await choose(f, 'keep');
    assert.equal(f.label('decisions-position'), '2 of 4');
    await f.press('decisions-previous');
    assert.equal(f.modifiers('decisions-choice-keep').buttonStyle, 'glassProminent', 'the answer replaces the suggestion');
    assert.equal(f.modifiers('decisions-choice-keep').accessibilityLabel, 'Keep open, chosen');
    assert.equal(f.modifiers('decisions-choice-close').buttonStyle, 'glass');
    assert.equal(f.button('decisions-choice-keep').findAll(node => node.props.systemName === 'checkmark' && typeof node.type === 'string').length, 1);

    await f.press('decisions-hide');
    assert.ok(!f.has('decisions-position') && !f.has('decisions-back'), 'close removes the card completely');
    assert.equal(f.label(OPEN), 'Continue');
    await f.press(OPEN);
    assert.equal(f.label('decisions-position'), '2 of 4', 'Continue starts at the first unanswered one');
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.submitted, []);
  } finally { await f.dispose(); }
});

test('the answers send once, close only what they name, and can be reopened', async () => {
  const f = await fixture();
  try {
    await f.press(OPEN);
    await choose(f, 'close');
    await choose(f, 'skip');
    await choose(f, 'keep');
    assert.ok(!f.has('decisions-info'), 'nothing more to read about this one');
    await choose(f, 'yes');

    assert.ok(f.text().includes('Your answers'));
    assert.equal(f.label('decisions-send'), 'Send and close 1 task');
    assert.equal(f.textModifiers('Close task', 'decisions-row-built/t1').foregroundStyle, 'accent');
    assert.notEqual(f.textModifiers('Keep open', 'decisions-row-built/t3').foregroundStyle, 'accent');
    assert.equal(f.textModifiers('Task 1', 'decisions-row-built/t1').lineLimit, 1);
    assert.deepEqual(f.calls, [], 'answering never touches a task');

    await f.press('decisions-send');
    assert.deepEqual(f.calls, ['comment:1:Shipped.', 'completed:1']);
    assert.deepEqual(f.submitted, [shared.decisionReport(cleanup, f.saved().state)]);
    assert.match(f.submitted[0]!, /1 task was closed from the app/);
    assert.ok(!f.has('decisions-send'), 'the card closes');
    assert.ok(f.text().includes('Answers sent. 1 task closed.'));
    assert.equal(f.label(OPEN), 'See answers');
    assert.equal(f.label(REOPEN), 'Reopen 1 task');
    assert.equal((await f.reloaded())?.sent, true, 'the send is remembered');

    await f.press(OPEN);
    assert.ok(f.text().includes('Your answers'));
    assert.ok(!f.has('decisions-send'), 'nothing new to send');
    await f.press('decisions-row-calls/q1');
    await choose(f, 'no');
    assert.equal(f.label('decisions-send'), 'Send answers', 'a changed answer can be sent');
    await f.press('decisions-hide');

    await f.press(REOPEN);
    assert.deepEqual(f.calls.slice(-2), ['pending:1', 'blocked:1'], 'Reopen puts back the status it had');
    assert.ok(f.text().includes('Answers sent.'));
    assert.ok(!f.has(REOPEN));
    assert.equal(f.submitted.length, 1);
  } finally { await f.dispose(); }
});

test('a task that cannot close keeps the card open, says why and sends nothing', async () => {
  const f = await fixture();
  try {
    await f.press(OPEN);
    await choose(f, 'close');
    await choose(f, 'close');
    await f.press('decisions-position');
    assert.ok(f.text().includes('Not answered'));
    assert.equal(f.label('decisions-send'), 'Send and close 2 tasks');

    f.server.failing.add('2');
    await f.press('decisions-send');
    assert.deepEqual(f.submitted, []);
    assert.match(f.label('decisions-row-built/t2'), /The server did not answer\./);
    assert.doesNotMatch(f.label('decisions-row-built/t1'), /did not answer/);
    assert.equal(f.label('decisions-send'), 'Send and close 1 task');
    assert.ok(f.text().includes('1 task closed. Your answers are not sent yet.'));

    await f.press('decisions-row-built/t1');
    assert.equal(f.modifiers('decisions-choice-keep').disabled, true, 'a closed task keeps its answer');
    assert.ok(f.text().includes('This task is already closed.'));
    await f.press('decisions-position');

    f.server.failing.clear();
    await f.press('decisions-send');
    assert.equal(f.submitted.length, 1);
    assert.ok(f.text().includes('Answers sent. 2 tasks closed.'));
    assert.equal(f.calls.filter(call => call === 'completed:1').length, 1);
  } finally { await f.dispose(); }
});

test('a second tap while the answers are going does nothing', async () => {
  const f = await fixture();
  try {
    await f.press(OPEN);
    await choose(f, 'close');
    await f.press('decisions-position');
    let release!: () => void;
    f.server.hold = new Promise<void>(resolve => { release = resolve; });
    const tap = f.button('decisions-send').props.onPress;
    await act(async () => { tap(); tap(); });
    assert.equal(f.modifiers('decisions-send').disabled, true);
    assert.equal(f.modifiers('decisions-row-built/t1').disabled, true);
    await act(async () => { tap(); });
    await act(async () => { release(); await new Promise(resolve => setImmediate(resolve)); });
    assert.deepEqual(f.calls, ['comment:1:Shipped.', 'completed:1']);
    assert.equal(f.submitted.length, 1);
  } finally { await f.dispose(); }
});

test('no task closes while the message cannot go', async () => {
  const f = await fixture();
  try {
    await f.press(OPEN);
    await choose(f, 'close');
    await f.press('decisions-position');
    f.server.blocked = 'Computer offline. Wake it and try again.';
    await f.press('decisions-send');
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.submitted, []);
    assert.ok(f.text().includes('Computer offline. Wake it and try again.'));

    f.server.blocked = undefined;
    await f.press('decisions-send');
    assert.equal(f.submitted.length, 1);
  } finally { await f.dispose(); }
});

test('Send waits for an answer and a suggestion is never one', async () => {
  const f = await fixture();
  try {
    await f.press(OPEN);
    await f.press('decisions-position');
    assert.equal(f.text().filter(text => text === 'Not answered').length, 4);
    assert.equal(f.label('decisions-send'), 'Send answers');
    assert.equal(f.modifiers('decisions-send').disabled, true);
    await f.press('decisions-row-built/t3');
    assert.equal(f.label('decisions-position'), '3 of 4');
  } finally { await f.dispose(); }
});

test('asking about a question quotes it and leaves one button back', async () => {
  const f = await fixture();
  try {
    assert.equal(f.composer().cardOpen, false);
    assert.equal(await f.send('hello'), 'hello');
    await f.press(OPEN);
    assert.equal(f.composer().placeholder, 'Ask about this question');

    await f.keyboard(true);
    assert.ok(!f.has('decisions-choice-close'), 'the card gives way to the keyboard');
    assert.ok(f.text().includes('Asking about'));
    assert.equal(f.textModifiers('Task 1').lineLimit, 2);

    assert.equal(await f.send('Why?'), 'About “Task 1”:\nWhy?');
    assert.equal(f.composer().cardOpen, false);
    assert.equal(f.composer().placeholder, undefined);
    assert.equal(f.label('decisions-back'), 'Back to question 1 of 4');
    assert.equal(await f.send('And then?'), 'And then?');

    await f.keyboard(false);
    f.reveals.length = 0;
    await f.press('decisions-back');
    assert.deepEqual(f.reveals, ['keyboard down', 'composer shown']);
    assert.equal(f.label('decisions-position'), '1 of 4');

    await f.keyboard(true);
    await f.press('decisions-unquote');
    assert.equal(await f.send('Why?'), 'Why?');
    await f.keyboard(false);
    assert.ok(!f.has('decisions-position') && !f.has('decisions-back'));
  } finally { await f.dispose(); }
});

test('the keyboard hides the answers, and a typed message puts them away', async () => {
  const f = await fixture();
  try {
    await f.press(OPEN);
    await f.press('decisions-position');
    await f.keyboard(true);
    assert.ok(!f.text().includes('Your answers'));
    await f.keyboard(false);
    assert.ok(f.text().includes('Your answers'));
    assert.equal(await f.send('hold on'), 'hold on');
    assert.ok(!f.text().includes('Your answers'));
    assert.ok(!f.has('decisions-back'));
  } finally { await f.dispose(); }
});

test('details answer the same question and then return to the cards', async () => {
  const f = await fixture();
  try {
    await f.press(OPEN);
    await f.press('decisions-info');
    assert.ok(f.has('decisions-detail-choice-close'));
    await f.press('decisions-detail-choice-keep');
    assert.ok(!f.has('decisions-detail-choice-close'));
    assert.equal(f.label('decisions-position'), '2 of 4');
    assert.deepEqual(f.saved().state.marks, { 'built/t1': 'keep' });
  } finally { await f.dispose(); }
});

test('three choices share a row with Skip below, and every label is shown whole', async () => {
  const f = await fixture(sizes);
  try {
    await f.press(`decisions-open-${sizes.id}`);
    assert.ok(f.text().includes('1 question for you'));
    const buttonsBeside = (id: string) => {
      let node = f.button(id).parent!;
      while (node.type !== ('HStack' as any)) node = node.parent!;
      return node.findAll(child => child.type === ('Button' as any)).length;
    };
    assert.equal(buttonsBeside('decisions-choice-s'), 3);
    assert.equal(buttonsBeside('decisions-choice-skip'), 1);
    for (const label of ['Small', 'Medium', 'Large', 'Skip']) assert.ok(!('lineLimit' in f.textModifiers(label)));
  } finally { await f.dispose(); }
});
