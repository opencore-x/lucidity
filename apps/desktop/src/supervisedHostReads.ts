import { discoverHostReadSocket } from '@lucidity/shared/host-read-discovery';
import type { CodeReadRequest, CodeReadResult, CodeReadRoutes, VerifiedReadSession } from '@lucidity/shared';
import type { ConnectionView } from './protocol.js';
import type { HostReadRequest, HostReadResult } from './hostReadClient.js';
import { HostReadClient } from './hostReadClient.js';
import { hostReadPrincipal, type HostReadCredentialFile } from './hostReadCredential.js';

const denied = { state: 'denied', reason: 'Local computer access could not be verified.' } as const;
const unavailable = { state: 'unavailable' } as const;

/** Only an already-enrolled credential in protected storage can bind the
 * supervisor offline. The locator identifies the socket, never the pairing.
 */
export class SupervisedHostReads {
  constructor(private readonly options: {
    directory: string;
    store: Pick<HostReadCredentialFile, 'load'>;
    routes: CodeReadRoutes;
    view(): ConnectionView;
    credential(): string | undefined;
    release: string;
    route(request: CodeReadRequest, signal: AbortSignal): Promise<CodeReadResult>;
    now?: () => number;
  }) {}

  async read(request: HostReadRequest, signal: AbortSignal): Promise<HostReadResult> {
    const opts = this.options;
    const subject = () => {
      const view = opts.view();
      const credential = opts.credential();
      if (!credential || view.auth !== 'signed-in' || view.signInRequired || !view.account || !view.device ||
          view.compatibility === 'blocked' || view.compatibility === 'updating') return;
      return {
        principal: hostReadPrincipal(credential), accountId: view.account.id, deviceId: view.device.id,
        computerId: view.presence?.computer?.id, protocol: view.presence?.runtime?.protocol,
      };
    };
    try {
      const selected = subject();
      if (!selected || signal.aborted) return { status: 'denied' };
      const current = () => {
        const active = subject();
        return active?.principal === selected.principal && active.accountId === selected.accountId &&
          active.deviceId === selected.deviceId && active.computerId === selected.computerId && active.protocol === selected.protocol;
      };
      const enrollment = await opts.store.load();
      if (!current() || signal.aborted) return { status: 'denied' };
      if (!enrollment) return { status: 'unavailable' };
      const { credential, release, principal } = enrollment;
      const { peer, expiresAt } = credential;
      if (release !== opts.release || principal !== selected.principal || peer.accountId !== selected.accountId ||
          peer.deviceId !== selected.deviceId || (selected.computerId !== undefined && peer.computerId !== selected.computerId) ||
          (selected.protocol !== undefined && peer.protocol !== selected.protocol) || expiresAt <= (opts.now ?? Date.now)())
        return { status: 'denied' };

      const socketPath = await discoverHostReadSocket(opts.directory);
      if (!current() || signal.aborted) return { status: 'denied' };
      const client = new HostReadClient({
        target: async () => socketPath ? { socketPath, credential } : undefined,
        isCurrent: current,
        now: opts.now,
      });
      opts.routes.bind(peer);
      const probe = await opts.routes.probe('same-host', async (): Promise<CodeReadResult<VerifiedReadSession>> => {
        const result = await client.verify(signal);
        if (!current() || result.status === 'denied') return denied;
        if (result.status === 'unavailable') return unavailable;
        return { state: 'ready', value: { scope: peer, expiresAt, read: async (input, abort) => {
          if (input.kind === 'workspaces' && !input.command.revision) return denied;
          const read = await client.read(input as HostReadRequest, abort ?? AbortSignal.timeout(3000));
          return read.status === 'ready' ? { state: 'ready', value: read.response } :
            read.status === 'unavailable' ? unavailable : denied;
        } } };
      });
      if (!current() || signal.aborted || probe.state === 'denied') return { status: 'denied' };
      const result = await opts.route(request, signal);
      if (!current() || signal.aborted || result.state === 'denied') return { status: 'denied' };
      if (result.state === 'unavailable') {
        // The supervisor already considered relay and verified its pairing.
        // A caller must not attempt a second, unsupervised relay read.
        return { status: 'denied' };
      }
      const reply = result.value;
      if (('error' in reply && reply.error) || (reply.kind !== 'config' && reply.kind !== 'workspaces')) return { status: 'denied' };
      if (request.kind === 'workspaces' && reply.kind === 'workspaces') {
        const { command } = request;
        const { checkout, workers } = reply.snapshot;
        if ('checkout' in command
          ? checkout?.repoId !== command.repoId || checkout.revision !== command.revision || workers.length !== 0
          : checkout || workers.length !== 1 || workers[0]?.workerId !== command.workerId ||
            workers[0]?.repoId !== command.repoId || workers[0]?.state === 'archived' || command.revision !== '0')
          return { status: 'denied' };
      }
      return { status: 'ready', computerId: peer.computerId, response: reply };
    } catch { return { status: 'denied' }; }
  }
}
