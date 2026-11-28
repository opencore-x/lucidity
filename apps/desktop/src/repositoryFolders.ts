import type { ConnectionView } from './protocol.js';

export class RepositoryFolders {
  constructor(private readonly options: {
    view(): ConnectionView;
    choose(): Promise<string[]>;
    add(computerId: string, paths: string[]): Promise<{ id: string; path: string }[]>;
  }) {}
  async choose() {
    const before = this.options.view();
    const computerId = before.presence?.computer?.id;
    const allowed = (view: ConnectionView) => view.auth === 'signed-in' && !!before.account?.id && view.connected && view.workReady !== false
      && view.presence?.daemonConnected && view.presence.readOnly === false && !!computerId
      && view.localComputerId === computerId && view.presence.computer?.id === computerId
      && view.account?.id === before.account?.id;
    if (!allowed(before)) throw Error('Add folders from Lucidity on the computer running your agents, with control on this device.');
    const paths = await this.options.choose();
    if (!allowed(this.options.view())) throw Error('The connected account or computer changed. Choose your folders again.');
    if (!paths.length) return null;
    const added = await this.options.add(computerId!, paths);
    if (!allowed(this.options.view())) throw Error('The connection changed. Refresh repositories to check the saved folders.');
    return added;
  }
}
