import { hostname } from 'node:os';
import { z } from 'zod';
import { setupRequest, SetupRequestError, setupResponse } from './setupRequest.js';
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
type Phase = 'state' | 'pairing' | 'identity' | 'approval' | 'installer' | 'begin' | 'poll' |
  'switch' | 'disconnect' | 'finish' | 'start-background' | 'registration' | 'compatibility' | 'refresh';
type Reason = 'local' | 'network' | 'server' | 'sign-in' | 'initialization' | 'compatibility' | 'pairing';
type Attempt = { phase: Phase; started: number };
type Options = {
  diagnostic?: (event: 'computer-setup-failed', details: { phase: Phase; reason: Reason; elapsedMs: number }) => void;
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
class SetupError extends Error {
  constructor(message: string, readonly reason: Reason = 'pairing') { super(message); }
}
const localFailure: Partial<Record<Phase, string>> = {
  identity: 'Couldn’t read this computer’s local settings. Check file permissions and try again.',
  approval: 'Couldn’t verify the saved approval on this computer. Review the pairing and try again.',
  begin: 'Couldn’t start pairing on this computer. Close any other setup window and try again.',
  poll: 'Couldn’t check approval on this computer. Review the pairing and try again.',
  finish: 'Couldn’t finish local pairing. Check file permissions and try again.',
};
class Changed extends SetupError { constructor() { super(changed); } }

export class ComputerSetup {
  private reviewed?: { session: Session; pairing: Pairing };
  private operation?: { session: Session; value: Info; disconnect: boolean };
  private busy = false;
  private attempted?: string;
  private lastReadFailure?: string;

  constructor(private readonly options: Options) {}

  // Inspect once per paired installation, never on each network flap.
  onConnection() {
    const { auth, account, connected, presence } = this.options.view();
    if (auth !== 'signed-in') { this.lastReadFailure = undefined; this.attempted = undefined; this.reviewed = undefined; return; }
    const host = presence?.computer;
    if (this.busy || !account || !connected || !host) return;
    if (presence.daemonConnected && !presence.runtime) return;
    const key = JSON.stringify([account.id, host.id, host.pairedAt]);
    if (key === this.attempted) return;
    this.attempted = key;
    if (presence.daemonConnected && presence.runtime?.managedUpdates === 1) return;
    const attempt: Attempt = { phase: 'identity', started: Date.now() };
    void this.restore(host.id, account.id, attempt).catch(error => { this.failure(error, attempt, true); });
  }

  private async restore(computerId: string, accountId: string, attempt: Attempt) {
    const local = await this.options.local.identity();
    if (local.id !== computerId) return;
    attempt.phase = 'approval';
    const pending = await this.options.local.approvedPending(accountId, computerId);
    if (!pending && local.owner !== accountId) return;
    const now = this.options.view();
    if (this.busy || now.account?.id !== accountId || now.presence?.computer?.id !== computerId) return;
    attempt.phase = 'pairing';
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
    const response = await setupRequest(this.options.fetch ?? fetch, new URL('/api/computer-setup' + (action ? '/' + action : ''), this.options.apiUrl), {
      method: action ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { Authorization: 'Bearer ' + session.credential, 'Content-Type': 'application/json' },
      body: action ? JSON.stringify(body) : undefined,
    });
    this.session(session);
    if (response.status === 403 || response.status === 401) throw new SetupError('Sign in again to manage this computer.', 'sign-in');
    const json = await setupResponse(response);
    if (!response.ok) {
      if (json?.code === 'COMPUTER_CHANGED') throw new Changed();
      if (json?.code === 'COMPUTER_BUSY') throw new SetupError('Wait for current work to finish, then try again.');
      throw new SetupError('Couldn’t change this connection. Check the pairing and try again.', 'server');
    }
    const parsed = pairing.safeParse(json);
    if (!parsed.success) throw new SetupRequestError('server');
    return parsed.data;
  }

  private current(session: Session) {
    return this.operation?.session.credential === session.credential && this.operation.session.accountId === session.accountId
      ? this.operation.value : undefined;
  }

  private failure(error: unknown, attempt: Attempt, read = false) {
    const failure = error instanceof SetupError || error instanceof SetupRequestError ? error :
      new SetupError(localFailure[attempt.phase] ?? 'Couldn’t complete local setup. Reopen Lucidity Build and try again.', 'local');
    const { phase, started } = attempt;
    const { reason } = failure;
    const key = phase + ':' + reason;
    if (!read || this.lastReadFailure !== key) {
      this.options.diagnostic?.('computer-setup-failed', { phase, reason, elapsedMs: Math.max(0, Date.now() - started) });
    }
    this.lastReadFailure = key;
    return failure;
  }

  private result(error: SetupError | SetupRequestError, base?: Info): Info {
    return { ...computer, verifiedLocal: false, ...base, status: error instanceof Changed ? 'changed' : 'failed',
      message: error.message };
  }

  async info(): Promise<Info> {
    const session = this.session();
    const active = this.current(session);
    if (this.busy && active) return active;
    const attempt: Attempt = { phase: 'pairing', started: Date.now() };
    try {
      const remote = await this.api(session);
      attempt.phase = 'identity';
      const local = await this.options.local.identity().catch(error => {
        // A broken local installation must not prevent using a remote computer.
        const reconcilingDisconnect = active?.status === 'checking' && this.operation?.disconnect;
        if (!reconcilingDisconnect && (!remote.computerId || active?.status === 'checking')) throw error;
        this.failure(error, attempt, true);
        return undefined;
      });
      this.session(session);
      if (this.busy && this.current(session)) return this.current(session)!;
      this.reviewed = { session, pairing: remote };
      const now: Info = { ...computer, ...remote, verifiedLocal: !!local && matches(local, remote, session), status: 'idle' };
      if (active?.status === 'checking') {
        // Never repeat a write on a timeout. Resolve against the current server record.
        if (this.operation?.disconnect && !remote.computerId && active.computerId) return { ...now, status: 'disconnected' };
        if (!same(active, remote)) {
          attempt.phase = 'approval';
          if (!this.operation?.disconnect && remote.computerId && local?.id === remote.computerId &&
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
      if (local) this.lastReadFailure = undefined;
      if (active && same(active, remote)) return { ...now, status: active.status, message: active.message };
      return now;
    } catch (error) {
      // Preserve the uncertain write for reconciliation on the next read.
      return this.result(this.failure(error, attempt, true));
    }
  }

  async start(): Promise<DaemonSetupState> {
    const started = Date.now();
    const state = await this.options.setup.state().catch(() => ({ available: false, running: false }));
    if (!state.available) {
      const error = new SetupError('Update Lucidity to set up this computer.', 'initialization');
      this.failure(error, { phase: 'state', started });
      return { ...state, message: error.message };
    }
    if (state.running || this.busy) return { available: true, running: true };
    const result = await this.run('local', undefined);
    if (result.status === 'changed') throw new Changed();
    if (result.status === 'checking') return { available: true, running: false, message: result.message ?? 'Check the current pairing before trying again.' };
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
    this.lastReadFailure = undefined;
    const attempt: Attempt = { phase: 'pairing', started: Date.now() };
    try {
      const remote = await this.api(session);
      if (!same(remote, old)) throw new Changed();
      Object.assign(value, remote);
      if (remote.activeWork) throw new SetupError('Wait for current work to finish, then try again.');
      const guard = { expectedComputerId: paired?.id ?? null, expectedPairedAt: paired?.pairedAt };
      if (action === 'disconnect') {
        value.status = 'checking';
        attempt.phase = 'disconnect';
        const result = await this.api(session, 'disconnect', guard);
        if (result.computerId) throw new Changed();
        return this.operation.value = { ...computer, status: 'disconnected', verifiedLocal: false };
      }
      attempt.phase = 'identity';
      const identity = await this.options.local.identity();
      this.session(session);
      const repair = action === 'local' && !!paired;
      attempt.phase = 'approval';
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
        attempt.phase = 'installer';
        let sessionOpened = false;
        await this.options.setup.withSession(async call => {
          sessionOpened = true;
          this.session(session);
          if (pending) await this.finish(call, pending, session, attempt);
          else if (!repair) {
            attempt.phase = 'begin';
            const begin = await call('begin', { accountId: session.accountId, replaceConfigHash: identity.configHash });
            const code = z.string().regex(/^[A-F0-9]{24}$/).parse(begin.code);
            attempt.phase = 'poll';
            const status = await call('poll');
            if (status.status === 'pending') {
              value.status = 'checking';
              attempt.phase = 'switch';
              try { await this.api(session, 'switch', { ...guard, code }); }
              catch (error) {
                if (error instanceof SetupError) throw error;
                attempt.phase = 'poll';
                const approval = await call('poll');
                if (approval.status !== 'approved') {
                  attempt.phase = 'switch';
                  throw error;
                }
              }
            } else if (status.status !== 'approved') throw new Changed();
            await this.finish(call, code, session, attempt);
          }
          attempt.phase = 'identity';
          const saved = await this.options.local.identity();
          attempt.phase = 'pairing';
          const latest = await this.api(session);
          if (!matches(saved, latest, session) || (repair && !same(latest, old))) throw new Changed();
          this.session(session);
          value.status = 'preparing';
          Object.assign(value, latest, { verifiedLocal: true });
          attempt.phase = 'start-background';
          try { await call('start-background'); }
          catch { throw new SetupError('Lucidity couldn’t start its background service. Try again.', 'initialization'); }
        }).catch(error => {
          if (sessionOpened) throw error;
          if (error?.code === 'ENOSPC' || error?.code === 'EDQUOT')
            throw new SetupError('There isn’t enough disk space for Lucidity. Free up space and try again.', 'initialization');
          throw new SetupError('Lucidity couldn’t prepare the local installer. Try again. If this keeps happening, check for a Lucidity Build update.', 'initialization');
        });
      }
      this.attempted = JSON.stringify([session.accountId, value.computerId, value.pairedAt]);
      await this.waitForComputer(session, value, attempt);
      attempt.phase = 'refresh';
      await this.options.refresh();
      this.session(session);
      value.status = 'connected';
    } catch (error) {
      const failure = this.failure(error, attempt);
      // Classify only for display. A lost reply still requires reconciliation.
      if (value.status === 'checking' && !(error instanceof SetupError)) value.message = failure.message;
      else this.operation.value = this.result(failure, value);
    } finally { this.busy = false; }
    return this.operation.value;
  }

  private async waitForComputer(session: Session, pairing: Pairing, attempt: Attempt) {
    attempt.phase = 'registration';
    // A first managed launch can take over a minute. Registration and the
    // signed compatibility check arrive on independent connections.
    const deadline = Date.now() + (this.options.readyTimeoutMs ?? 120_000);
    for (;;) {
      this.session(session);
      const view = this.options.view();
      if (view.signInRequired) throw new SetupError('Sign in again to manage this computer.', 'sign-in');
      const host = view.presence?.computer;
      const online = view.connected && view.presence?.daemonConnected &&
        host?.id === pairing.computerId && host?.pairedAt === pairing.pairedAt;
      const registered = online && !!view.presence?.runtime;
      attempt.phase = registered ? 'compatibility' : 'registration';
      if (registered && view.workReady !== false) return;
      if (registered && view.compatibility === 'blocked')
        throw new SetupError(view.message || 'Update Lucidity Build to connect to this computer.', 'compatibility');
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        if (!view.connected) throw new SetupError('Lucidity lost its connection. Check your network and try again.', 'network');
        if (online && !registered) throw new SetupError('The background service connected but didn’t finish starting. Try again to restart it.', 'initialization');
        if (registered) throw new SetupError(view.compatibility === 'updating'
          ? 'Your computer is still updating. Wait for the update to finish, then try again.'
          : 'Lucidity couldn’t verify compatibility. Check your connection and try again.', 'compatibility');
        throw new SetupError('This computer has not connected yet. Its pairing is saved. Try again to start the background service.', 'initialization');
      }
      await new Promise(resolve => setTimeout(resolve, Math.min(500, remaining)));
    }
  }

  private async finish(call: SetupCall, code: string, session: Session, attempt: Attempt) {
    attempt.phase = 'approval';
    if (await this.options.local.pendingOwner(code) !== session.accountId) throw new Changed();
    this.session(session);
    attempt.phase = 'finish';
    await call('finish');
  }
}
