import { isDeepStrictEqual } from 'node:util';
import { discoverHostReadSocket } from '@lucidity/shared/host-read-discovery';
import type { CodeReadRequest, CodeReadResult, CodeReadRoutes, VerifiedReadSession } from '@lucidity/shared';
import type { ConnectionView } from './protocol.js';
import type { HostReadRequest, HostReadResult } from './hostReadClient.js';
import { HostReadClient } from './hostReadClient.js';
import { hostReadPrincipal, type HostReadCredentialFile, type StoredHostRead } from './hostReadCredential.js';

const denied = { state: 'denied', reason: 'Local computer access could not be verified.' } as const;
const unavailable = { state: 'unavailable' } as const;
type Target = { socketPath?: string; enrollment: StoredHostRead };
type Probe = CodeReadResult<VerifiedReadSession>;
type ReadGroup = { target: Target; callers: number; probe: Promise<Probe> };

function waitForProbe(probe: Promise<Probe>, signal: AbortSignal) {
  if (signal.aborted) return Promise.resolve(denied);
  return new Promise<Probe>(resolve => {
    const abort = () => resolve(denied);
    signal.addEventListener('abort', abort, { once: true });
    void probe.then(result => {
      signal.removeEventListener('abort', abort);
      resolve(result);
    });
  });
}

/** Only an already-enrolled credential in protected storage can bind the
 * supervisor offline. The locator identifies the socket, never the pairing.
 */
export class SupervisedHostReads {
  private active?: ReadGroup;
  private probing = Promise.resolve();

  constructor(private readonly options: {
    directory: string;
    store: Pick<HostReadCredentialFile, 'load'>;
    routes: CodeReadRoutes;
    view(): ConnectionView;
    credential(): string | undefined;
    release: string;
    route(request: CodeReadRequest, signal: AbortSignal): Promise<CodeReadResult>;
    lifecycle?(): AbortSignal;
    now?: () => number;
  }) {}

  private acquire(target: Target, current: () => boolean) {
    if (this.active && isDeepStrictEqual(this.active.target, target)) {
      this.active.callers++;
      return this.active;
    }
    const opts = this.options;
    const { socketPath, enrollment: { credential } } = target;
    const { peer, expiresAt } = credential;
    // Wait for a superseded probe to settle before asking the supervisor to
    // verify a replacement. Its probe coalescing is keyed by route, not target.
    const probe = this.probing.then(async (): Promise<Probe> => {
      if (this.active !== group || !current()) return denied;
      const client = new HostReadClient({
        target: async () => socketPath ? { socketPath, credential } : undefined,
        isCurrent: () => this.active === group && current(),
        now: opts.now,
      });
      opts.routes.bind(peer);
      return opts.routes.probe('same-host', async (): Promise<Probe> => {
        // A cancelled reader must not abort verification for its siblings.
        const result = await client.verify(AbortSignal.timeout(3000));
        if (result.status === 'denied') return denied;
        if (result.status === 'unavailable') return unavailable;
        return { state: 'ready', value: { scope: peer, expiresAt, read: async (input, abort) => {
          if (!current()) return denied;
          // An unavailable replacement may leave a previous session installed.
          // Never use that session's socket for the replacement reader.
          if (this.active !== group) return unavailable;
          if (input.kind === 'workspaces' && !input.command.revision) return denied;
          const read = await client.read(input as HostReadRequest, abort ?? AbortSignal.timeout(3000));
          return read.status === 'ready' ? { state: 'ready', value: read.response } :
            read.status === 'unavailable' ? unavailable : denied;
        } } };
      });
    }).catch(() => denied);
    const group: ReadGroup = { target, callers: 1, probe };
    this.probing = probe.then(() => undefined);
    return this.active = group;
  }

  async read(request: HostReadRequest, signal: AbortSignal): Promise<HostReadResult> {
    const opts = this.options;
    if (opts.lifecycle) signal = AbortSignal.any([signal, opts.lifecycle()]);
    const subject = () => {
      const view = opts.view();
      const credential = opts.credential();
      if (!credential || view.auth !== 'signed-in' || view.signInRequired || !view.account || !view.device ||
          view.compatibility === 'blocked' || view.compatibility === 'updating') return;
      return {
        principal: hostReadPrincipal(credential), accountId: view.account.id, deviceId: view.device.id,
        computerId: view.presence?.computer?.id ?? view.localComputerId, protocol: view.presence?.runtime?.protocol,
      };
    };
    let group: ReadGroup | undefined;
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
      group = this.acquire({ enrollment, socketPath }, current);
      const live = () => this.active === group && current() && !signal.aborted && expiresAt > (opts.now ?? Date.now)();
      const sameTarget = async () => {
        if (!live()) return false;
        const [saved, endpoint] = await Promise.all([opts.store.load(), discoverHostReadSocket(opts.directory)]);
        return live() && isDeepStrictEqual(saved, enrollment) && endpoint === socketPath;
      };
      const probe = await waitForProbe(group.probe, signal);
      if (probe.state === 'denied' || !live() || (probe.state === 'unavailable' && !await sameTarget()))
        return { status: 'denied' };
      const result = await opts.route(request, signal);
      if (!live() || result.state === 'denied') return { status: 'denied' };
      if (result.state === 'unavailable') {
        // The supervisor already considered relay and verified its pairing.
        // A caller must not attempt a second, unsupervised relay read.
        return { status: 'denied' };
      }
      const reply = result.value;
      const expected = request.kind === 'getConfig' ? 'config' : request.kind === 'workspaces' ? 'workspaces' : 'workspaceDiscovery';
      if (('error' in reply && reply.error) || reply.kind !== expected) return { status: 'denied' };
      if (request.kind === 'workspaces' && reply.kind === 'workspaces') {
        const { command } = request;
        const { checkout, workers } = reply.snapshot;
        if ('checkout' in command
          ? checkout?.repoId !== command.repoId || checkout.revision !== command.revision || workers.length !== 0
          : checkout || workers.length !== 1 || workers[0]?.workerId !== command.workerId ||
            workers[0]?.repoId !== command.repoId || workers[0]?.state === 'archived' || command.revision !== '0')
          return { status: 'denied' };
      }
      return await sameTarget() ? { status: 'ready', computerId: peer.computerId, response: reply } : { status: 'denied' };
    } catch { return { status: 'denied' }; }
    finally {
      if (group && --group.callers === 0 && this.active === group) this.active = undefined;
    }
  }
}
