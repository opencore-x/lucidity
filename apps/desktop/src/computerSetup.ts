import { hostname } from 'node:os';
import { z } from 'zod';
import type { ConnectionView } from './protocol.js';
import type { DaemonSetupState, DesktopDaemonSetup, SetupCall } from './daemonSetup.js';
import type { LocalIdentity, LocalPairing } from './localPairing.js';

const pairing = z.object({
  computerId: z.string().min(1).optional(), pairedAt: z.string().datetime().optional(),
  sharedCredential: z.boolean().optional(), activeWork: z.boolean().optional(),
}).refine(p => !!p.computerId === !!p.pairedAt);
type Pairing = z.infer<typeof pairing>;
type Session = { accountId: string; credential: string };
type Status = 'idle' | 'preparing' | 'checking' | 'connected' | 'disconnected' | 'failed' | 'changed';
type Info = Pairing & { localName: string; platform: string; verifiedLocal: boolean; status: Status; message?: string };
type Options = {
  apiUrl: string;
  view: () => ConnectionView;
  credential: () => string | undefined;
  local: Pick<LocalPairing, 'identity' | 'pendingOwner' | 'approvedPending'>;
  setup: Pick<DesktopDaemonSetup, 'withSession' | 'state'>;
  refresh: () => Promise<void>;
  fetch?: typeof fetch;
  readyTimeoutMs?: number;
};
const computer = { localName: hostname().slice(0, 120) || 'This computer', platform: process.platform };
const same = (a: Pairing, b: Pairing) => a.computerId === b.computerId && a.pairedAt === b.pairedAt;
const matches = (id: LocalIdentity, p: Pairing, s: Session) =>
  !!p.computerId && id.id === p.computerId && id.owner === s.accountId;
const changed = 'The paired computer changed. Review the current connection before continuing.';
class SetupError extends Error {}
class Changed extends SetupError { constructor() { super(changed); } }

export class ComputerSetup {
  private reviewed?: { session: Session; pairing: Pairing };
  private operation?: { session: Session; value: Info; disconnect: boolean };
  private busy = false;
  private attempted?: string;

  constructor(private readonly options: Options) {}

  // Inspect once per paired installation, never on each network flap.
  onConnection() {
    const { auth, account, connected, presence } = this.options.view();
    if (auth !== 'signed-in') { this.attempted = undefined; this.reviewed = undefined; return; }
    const host = presence?.computer;
    if (this.busy || !account || !connected || !host) return;
    if (presence.daemonConnected && !presence.runtime) return;
    const key = JSON.stringify([account.id, host.id, host.pairedAt]);
    if (key === this.attempted) return;
    this.attempted = key;
    if (presence.daemonConnected && presence.runtime?.managedUpdates === 1) return;
    void this.restore(host.id, account.id).catch(() => { /* Keep the existing workspace available. */ });
  }

  private async restore(computerId: string, accountId: string) {
    const local = await this.options.local.identity();
    if (local.id !== computerId) return;
    const pending = await this.options.local.approvedPending(accountId, computerId);
    if (!pending && local.owner !== accountId) return;
    const now = this.options.view();
    if (this.busy || now.account?.id !== accountId || now.presence?.computer?.id !== computerId) return;
    const remote = await this.api(this.session());
    if (remote.computerId !== computerId || remote.activeWork || this.busy ||
        this.options.view().account?.id !== accountId || this.options.view().presence?.computer?.id !== computerId) return;
    await this.run('local', undefined);
  }

  private session(expected?: Session): Session {
    const view = this.options.view(), credential = this.options.credential();
    const accountId = view.account?.id;
    if (view.auth !== 'signed-in' || !credential || !accountId ||
        (expected && (accountId !== expected.accountId || credential !== expected.credential))) throw new Changed();
    return { accountId, credential };
  }

  private async api(session: Session, action?: 'switch' | 'disconnect', body?: unknown) {
    this.session(session);
    const response = await (this.options.fetch ?? fetch)(new URL('/api/computer-setup' + (action ? '/' + action : ''), this.options.apiUrl), {
      method: action ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { Authorization: 'Bearer ' + session.credential, 'Content-Type': 'application/json' },
      body: action ? JSON.stringify(body) : undefined,
    });
    this.session(session);
    if (response.status === 403 || response.status === 401) throw new SetupError('Sign in again to manage this computer.');
    const json = await response.json();
    if (!response.ok) {
      if (json?.code === 'COMPUTER_CHANGED') throw new Changed();
      if (json?.code === 'COMPUTER_BUSY') throw new SetupError('Wait for current work to finish, then try again.');
      if (response.status < 500) throw new SetupError('Couldn’t change this connection. Check the pairing and try again.');
      throw Error('Setup unavailable');
    }
    return pairing.parse(json);
  }

  private current(session: Session) {
    return this.operation?.session.credential === session.credential && this.operation.session.accountId === session.accountId
      ? this.operation.value : undefined;
  }

  private result(error: unknown, base?: Info): Info {
    return { ...computer, verifiedLocal: false, ...base, status: error instanceof Changed ? 'changed' : 'failed',
      message: error instanceof SetupError ? error.message : 'Couldn’t finish setup. Check your connection and try again.' };
  }

  async info(): Promise<Info> {
    const session = this.session();
    const active = this.current(session);
    if (this.busy && active) return active;
    try {
      const remote = await this.api(session);
      const local = await this.options.local.identity().catch((): LocalIdentity => ({}));
      this.session(session);
      if (this.busy && this.current(session)) return this.current(session)!;
      this.reviewed = { session, pairing: remote };
      const now: Info = { ...computer, ...remote, verifiedLocal: matches(local, remote, session), status: 'idle' };
      if (active?.status === 'checking') {
        // Never repeat a write on a timeout. Resolve against the current server record.
        if (this.operation?.disconnect && !remote.computerId && active.computerId) return { ...now, status: 'disconnected' };
        if (!same(active, remote)) {
          if (!this.operation?.disconnect && remote.computerId && local.id === remote.computerId &&
              await this.options.local.approvedPending(session.accountId, remote.computerId)) {
            const view = this.options.view();
            if (view.presence?.computer?.pairedAt !== remote.pairedAt || !view.connected) return active;
            this.session(session);
            return this.run('local', undefined);
          }
          return { ...now, status: 'changed' };
        }
        return this.result(new SetupError('The previous connection is still paired. Try again.'), now);
      }
      if (active && same(active, remote)) return { ...now, status: active.status, message: active.message };
      return now;
    } catch (error) {
      // Preserve the uncertain write for reconciliation on the next read.
      return this.result(error);
    }
  }

  async start(): Promise<DaemonSetupState> {
    const state = await this.options.setup.state();
    if (!state.available) return state;
    if (state.running || this.busy) return { available: true, running: true };
    const result = await this.run('local', undefined);
    if (result.status === 'changed') throw new Changed();
    if (result.status === 'checking') return { available: true, running: false, message: 'Check the current pairing before trying again.' };
    return { available: true, running: false, message: result.message };
  }

  async change(method: 'switchComputer' | 'disconnectComputer', input: unknown) {
    const { expectedComputerId, expectedPairedAt } = z.object({
      expectedComputerId: z.string().min(1).max(128), expectedPairedAt: z.string().datetime(),
    }).strict().parse(input);
    if (this.reviewed?.pairing.pairedAt !== expectedPairedAt) return this.result(new Changed());
    return this.run(method === 'switchComputer' ? 'switch' : 'disconnect', expectedComputerId);
  }

  private async run(action: 'local' | 'switch' | 'disconnect', expected?: string): Promise<Info> {
    const session = this.session();
    if (this.busy) return this.current(session) ?? this.result(new Changed());
    const reviewed = this.reviewed;
    const view = this.options.view();
    const paired = view.presence?.computer;
    if (!view.connected || paired === undefined) return this.result(new Changed());
    const old = { computerId: paired?.id, pairedAt: paired?.pairedAt };
    if (action !== 'local' && (!reviewed || reviewed.session.credential !== session.credential ||
        expected !== paired?.id || !same(reviewed.pairing, old))) return this.result(new Changed());
    const value: Info = { ...computer, ...old, status: 'preparing', verifiedLocal: false };
    this.operation = { session, value, disconnect: action === 'disconnect' };
    this.busy = true;
    try {
      const remote = await this.api(session);
      if (!same(remote, old)) throw new Changed();
      Object.assign(value, remote);
      if (remote.activeWork) throw new SetupError('Wait for current work to finish, then try again.');
      const guard = { expectedComputerId: paired?.id ?? null, expectedPairedAt: paired?.pairedAt };
      if (action === 'disconnect') {
        value.status = 'checking';
        const result = await this.api(session, 'disconnect', guard);
        if (result.computerId) throw new Changed();
        return this.operation.value = { ...computer, status: 'disconnected', verifiedLocal: false };
      }
      const identity = await this.options.local.identity();
      this.session(session);
      const repair = action === 'local' && !!paired;
      const pending = repair && paired ? await this.options.local.approvedPending(session.accountId, paired.id) : undefined;
      if (repair && !pending && !matches(identity, remote, session)) throw new Changed();
      if (identity.configHash && (identity.owner ?? identity.previousOwner) !== session.accountId)
        throw new SetupError('This computer is configured for another Lucidity account.');
      // Recheck a running managed service without starting another installation.
      const presence = this.options.view().presence;
      if (repair && !pending && presence?.daemonConnected && presence.runtime?.managedUpdates === 1 &&
          presence.computer?.id === old.computerId && presence.computer?.pairedAt === old.pairedAt) {
        value.verifiedLocal = true;
      } else {
        let sessionOpened = false;
        await this.options.setup.withSession(async call => {
          sessionOpened = true;
          this.session(session);
          if (pending) await this.finish(call, pending, session);
          else if (!repair) {
            const begin = await call('begin', { accountId: session.accountId, replaceConfigHash: identity.configHash });
            const code = z.string().regex(/^[A-F0-9]{24}$/).parse(begin.code);
            const status = await call('poll');
            if (status.status === 'pending') {
              value.status = 'checking';
              try { await this.api(session, 'switch', { ...guard, code }); }
              catch (error) {
                if (error instanceof SetupError || (await call('poll')).status !== 'approved') throw error;
              }
            } else if (status.status !== 'approved') throw new Changed();
            await this.finish(call, code, session);
          }
          const saved = await this.options.local.identity();
          const latest = await this.api(session);
          if (!matches(saved, latest, session) || (repair && !same(latest, old))) throw new Changed();
          this.session(session);
          value.status = 'preparing';
          Object.assign(value, latest, { verifiedLocal: true });
          try { await call('start-background'); }
          catch { throw new SetupError('Lucidity couldn’t start its background service. Check free disk space and try again.'); }
        }).catch(error => {
          if (!sessionOpened) throw new SetupError('Lucidity couldn’t prepare the local installer. Check free disk space or reinstall Lucidity Build.');
          throw error;
        });
      }
      this.attempted = JSON.stringify([session.accountId, value.computerId, value.pairedAt]);
      await this.waitForComputer(session, value);
      await this.options.refresh();
      this.session(session);
      value.status = 'connected';
    } catch (error) {
      if (value.status !== 'checking' || error instanceof SetupError) this.operation.value = this.result(error, value);
    } finally { this.busy = false; }
    return this.operation.value;
  }

  private async waitForComputer(session: Session, pairing: Pairing) {
    // A first managed launch can take over a minute. Registration and the
    // signed compatibility check arrive on independent connections.
    const deadline = Date.now() + (this.options.readyTimeoutMs ?? 120_000);
    for (;;) {
      this.session(session);
      const view = this.options.view();
      if (view.signInRequired) throw new SetupError('Sign in again to manage this computer.');
      const host = view.presence?.computer;
      const online = view.connected && view.presence?.daemonConnected &&
        host?.id === pairing.computerId && host?.pairedAt === pairing.pairedAt;
      const registered = online && !!view.presence?.runtime;
      if (registered && view.workReady !== false) return;
      if (registered && view.compatibility === 'blocked')
        throw new SetupError(view.message || 'Update Lucidity Build to connect to this computer.');
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        if (!view.connected) throw new SetupError('Lucidity lost its connection. Check your network and try again.');
        if (online && !registered) throw new SetupError('The background service connected but didn’t finish starting. Try again to restart it.');
        if (registered) throw new SetupError(view.compatibility === 'updating'
          ? 'Your computer is still updating. Wait for the update to finish, then try again.'
          : 'Lucidity couldn’t verify compatibility. Check your connection and try again.');
        throw new SetupError('This computer has not connected yet. Its pairing is saved. Try again to start the background service.');
      }
      await new Promise(resolve => setTimeout(resolve, Math.min(500, remaining)));
    }
  }

  private async finish(call: SetupCall, code: string, session: Session) {
    if (await this.options.local.pendingOwner(code) !== session.accountId) throw new Changed();
    this.session(session);
    await call('finish');
  }
}
