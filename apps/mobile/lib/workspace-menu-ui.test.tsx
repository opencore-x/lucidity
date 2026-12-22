import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { URL } from 'node:url';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import type { WorkerLane } from '@/hooks/useWorktrees';
import * as workspaceMenu from './worktree-menu';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const source = ts.transpileModule(readFileSync(new URL('../components/native/WorkspaceMenu.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

async function mount(t: TestContext, isPad: boolean) {
  const modules: Record<string, unknown> = {
    'react/jsx-runtime': jsx,
    'react-native': { Platform: { OS: 'ios', isPad } },
    '@expo/ui/swift-ui': new Proxy({}, { get: (_, name) => name }),
    '@expo/ui/swift-ui/modifiers': new Proxy({}, { get: (_, name) => (value: unknown) => ({ name, value }) }),
    '@/lib/worktree-menu': workspaceMenu,
    './lucidChat': { fabGlass: () => [], FAB_DIAMETER: 48, FAB_ICON_SIZE: 24, ACCENT: '#0000ff', YELLOW: '#ffff00' },
  };
  const exports = {} as { WorkspaceMenu: React.ComponentType<workspaceMenu.WorkspaceMenuProps> };
  new Function('exports', 'require', source)(exports, (name: string) => {
    assert.ok(name in modules, `Unexpected module ${name}`);
    return modules[name];
  });

  const worker: WorkerLane = { workerId: 'review', repoId: 'lucidity', title: 'Review', brief: '', status: 'review', messages: [] };
  const unread: WorkerLane = { ...worker, workerId: 'queue', title: 'Check the queue',
    messages: [{ id: 'reply', role: 'lucid', state: 'done', text: 'Synthetic reply' }] };
  const calls: string[] = [];
  const props: workspaceMenu.WorkspaceMenuProps = {
    repoId: 'lucidity', repoLabel: 'Lucidity', selectedWorker: 'review',
    workers: [worker, unread, { ...worker, workerId: 'old', archived: true }],
    repos: [{ id: 'tools', label: 'Tools' }], attention: [],
    onMain: () => calls.push('main'), onWorker: id => calls.push(id), onNewWorker: () => calls.push('new'),
    onRepo: id => calls.push(id), onChooseRepo: () => calls.push('choose'),
  };
  let view!: ReactTestRenderer;
  await act(() => { view = create(<exports.WorkspaceMenu {...props} />); });
  t.after(() => act(() => view.unmount()));
  return { view, calls };
}

test('the iPhone menu nests the current repo during restoration even before the repo list has it', async t => {
  const { view, calls } = await mount(t, false);
  const sections = view.root.findAll(node => String(node.type) === 'Section');
  assert.deepEqual(sections.map(section => section.props.title), ['New', 'Repositories']);
  const current = sections[1].find(node => String(node.type) === 'Menu' && node.props.label === 'Lucidity');
  assert.equal(current.props.systemImage, 'exclamationmark.circle.fill');
  const buttons = current.findAll(node => String(node.type) === 'Button');
  assert.deepEqual(buttons.map(node => [node.props.label, node.props.systemImage]), [
    ['Main', 'circle'], ['Review', 'circle.fill'], ['Check the queue', 'exclamationmark.circle.fill'],
  ]);
  const popup = view.root.findAll(node => String(node.type) === 'Menu')[0];
  assert.equal(popup.props.label.props.color, '#ffff00');
  assert.equal(popup.props.modifiers[0].value, 'Switch worktree or repository');
  assert.equal(view.root.findAll(node => String(node.type) === 'ProgressView').length, 0);
  const allButtons = view.root.findAll(node => String(node.type) === 'Button');
  assert.ok(allButtons.every(node => node.props.label !== 'Restoring workspaces…'));
  for (const label of ['New worktree', 'Choose repo', 'Main', 'Review', 'Tools']) {
    await act(() => allButtons.find(node => node.props.label === label)!.props.onPress());
  }
  assert.deepEqual(calls, ['new', 'choose', 'main', 'review', 'tools']);
});

test('the iPad menu keeps its separate current worktree section', async t => {
  const { view } = await mount(t, true);
  assert.deepEqual(view.root.findAll(node => String(node.type) === 'Section').map(section => section.props.title),
    ['New', 'Worktrees - Lucidity', 'Repositories']);
});
