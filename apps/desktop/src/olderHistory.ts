import { HistoryPages, type WorkspaceCommand, type WorkspaceRun, type WorkspaceSnapshot } from '@lucidity/shared';
import type { Message, Workspace } from './protocol.js';

/** Adapt the shared pager to the workbench's retained runs and its active view. */
export class OlderHistory {
  private readonly pages = new HistoryPages();
  private view?: { key: string; generation: number; controller: AbortController };

  select(key: string | undefined, generation: number) {
    if (key === this.view?.key && generation === this.view?.generation) return;
    this.view?.controller.abort();
    this.view = key === undefined ? undefined : { key, generation, controller: new AbortController() };
  }

  clear() {
    this.select(undefined, 0);
    this.pages.clear();
  }

  remove(key: string) {
    if (this.view?.key === key) this.select(undefined, this.view.generation);
    this.pages.clear(key);
  }

  observe(key: string, head: WorkspaceSnapshot, command: WorkspaceCommand, active: () => boolean,
    fetch: (command: WorkspaceCommand, signal: AbortSignal) => Promise<WorkspaceSnapshot>,
    apply: (runs: WorkspaceRun[]) => void) {
    this.pages.update(key, head, command => {
      const signal = this.view?.controller.signal;
      if (!signal || signal.aborted) return Promise.reject(new Error('Conversation changed'));
      return new Promise((resolve, reject) => {
        const cancel = () => reject(new Error('Conversation changed'));
        signal.addEventListener('abort', cancel, { once: true });
        void Promise.resolve().then(() => {
          if (signal.aborted) throw new Error('Conversation changed');
          return fetch(command, signal);
        }).then(resolve, reject)
          .finally(() => signal.removeEventListener('abort', cancel));
      });
    }, command, snapshot => apply(snapshot.runs ?? []), active);
  }

  async load(key: string, changed: () => void) {
    const view = this.view;
    if (view?.key !== key) return;
    const loading = this.pages.status(key) === 'loading';
    const pending = this.pages.loadOlder(key, () => this.view === view);
    if (loading) return pending;
    changed();
    try { await pending; } finally { changed(); }
  }

  state(key: string, order: readonly string[], messages: readonly Message[]): Pick<Workspace,
    'nextBefore' | 'olderHistoryStatus' | 'historyGapBefore'> {
    const boundary = this.pages.boundary(key);
    if (!boundary) return {};
    const { before, connected, following } = boundary;
    const index = order.indexOf(before);
    const followingAt = index < 0 ? order.findIndex(id => following.has(id)) : index;
    const detached = followingAt > 0 && order.slice(0, followingAt).some(id => !connected.has(id));
    const belongs = (message: Message, runs: ReadonlySet<string>) => runs.has(message.id.split(':', 1)[0]!);
    const gap = detached ? messages.find(message => message.id.startsWith(before + ':')) ??
      messages.find(message => belongs(message, following)) : undefined;
    return { nextBefore: before, olderHistoryStatus: this.pages.status(key), historyGapBefore: gap?.id };
  }
}
