import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create } from 'react-test-renderer';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ConnectionView, DesktopBridge, HostEvent, Workspace } from '../src/protocol';
import type { ComputerSettingsRequests, ComputerSettingsState } from '../src/computerSettings';

export async function settingsFixture(initial: ConnectionView, read: () => Promise<ComputerSettingsState>,
  save?: (input: ComputerSettingsRequests['saveComputerSettings']['input']) => Promise<ComputerSettingsState>) {
  const subscribers = new Set<(event: HostEvent) => void>();
  const bridge = {
    request: async (operation: string, input: ComputerSettingsRequests['saveComputerSettings']['input']) => {
      if (operation === 'connection') return initial;
      if (operation === 'computerSettings') return read();
      if (operation === 'saveComputerSettings' && save) return save(input);
      throw Error(`Unexpected Settings fixture request ${operation}`);
    },
    subscribe: (listener: (event: HostEvent) => void) => {
      subscribers.add(listener);
      return () => { subscribers.delete(listener); };
    },
  } as unknown as DesktopBridge;
  const attributes = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const saved = attributes.map(key => Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: Object.assign(new EventTarget(), { lucidityCode: bridge, reportError: assert.fail }) },
    document: { configurable: true, value: { hidden: true } },
    IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true },
  });
  const { useComputerSettings } = await import('./useComputerSettings');
  const { RepositorySidebar } = await import('./RepositorySidebar');
  let view!: ReturnType<typeof useComputerSettings>;
  function Probe({ active }: { active: boolean }) { view = useComputerSettings(active); return null; }
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(createElement(Probe, { active: true })); });
  return {
    get view() { return view; },
    machineName: () => view.loaded?.draft.machineName,
    async waitForSettings() {
      for (let i = 0; i < 50; i++) {
        if (view.loaded) return;
        await act(async () => { await sleep(5); });
      }
      assert.fail('The headless Settings hook did not receive its daemon response');
    },
    async change(connection: ConnectionView) {
      await act(async () => { for (const listener of subscribers) listener({ type: 'connection', connection }); });
    },
    async edit(machineName: string) { await act(async () => view.edit({ machineName })); },
    async active(active: boolean) { await act(async () => renderer.update(createElement(Probe, { active }))); },
    async reload() { await act(async () => { void view.load(true); }); },
    async save() {
      await act(async () => {
        const patch = view.preparedPatch();
        assert.ok(patch);
        void view.save(patch, true);
      });
    },
    async settle(action: () => void) { await act(async () => action()); },
    sidebar(workspace: Workspace) {
      const noop = () => {};
      return renderToStaticMarkup(createElement(RepositorySidebar, {
        workspaces: [workspace], collapsed: {}, repositoryOrder: [], worktreeOrder: {}, archiving: new Set<string>(),
        onReorder: noop, onToggle: noop, onSelect: noop, onNew: noop, onBrowse: noop,
        onClose: noop, onArchive: noop, onSettings: noop,
      }));
    },
    async close() {
      await act(async () => renderer.unmount());
      for (const [index, key] of attributes.entries()) {
        const descriptor = saved[index];
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    },
  };
}
