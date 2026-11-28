import { basename } from 'node:path';
import { errorText } from './errorText.js';
import type { ConnectionView, RepositoryFolderScan } from './protocol.js';

export class RepositoryFolders {
  private latest: RepositoryFolderScan | null = null;
  private choosing = false;

  constructor(private readonly options: {
    view(): ConnectionView;
    choose(): Promise<string[]>;
    add(computerId: string, paths: string[]): Promise<{ id: string; path: string }[]>;
    changed?: (scan: RepositoryFolderScan) => void;
  }) {}

  get scan(): RepositoryFolderScan | null {
    const view = this.options.view();
    return this.latest && view.auth === 'signed-in' && this.latest.accountId === view.account?.id
      && this.latest.computerId === view.presence?.computer?.id ? this.latest : null;
  }

  private update(scan: RepositoryFolderScan) {
    this.latest = scan;
    if (this.scan) this.options.changed?.(scan);
  }

  async choose() {
    const before = this.options.view();
    const computerId = before.presence?.computer?.id, accountId = before.account?.id;
    const allowed = (view: ConnectionView) => view.auth === 'signed-in' && view.connected && view.workReady !== false
      && view.presence?.daemonConnected && view.presence.readOnly === false
      && view.localComputerId === computerId && view.presence.computer?.id === computerId
      && view.account?.id === accountId;
    if (!accountId || !computerId || !allowed(before)) throw Error('Add folders from Lucidity on the computer running your agents, with control on this device.');
    if (this.choosing) throw Error('A folder scan is already in progress.');
    this.choosing = true;
    try {
      const paths = await this.options.choose();
      if (!allowed(this.options.view())) throw Error('The connected account or computer changed. Choose your folders again.');
      if (!paths.length) return null;
      const selection = { accountId, computerId, folders: paths.map(path => ({ name: basename(path) || path, path })) };
      this.update({ ...selection, status: 'scanning' });
      try {
        const added = await this.options.add(computerId, paths);
        if (!allowed(this.options.view())) throw Error('The connection changed. Refresh repositories to check the saved folders.');
        this.update({ ...selection, status: 'complete', count: added.length });
        return added;
      } catch (error) {
        this.update({ ...selection, status: 'failed', message: errorText(error) });
        throw error;
      }
    } finally { this.choosing = false; }
  }
}
