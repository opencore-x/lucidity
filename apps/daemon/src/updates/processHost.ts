import { fork, type ChildProcess, type ForkOptions, type SpawnOptions } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { ControlReplySchema, type ControlReply } from './processControl.js';
import type { ChildLaunchJournal } from './childLaunch.js';

export interface RuntimeHost {
  /** Start with all work sources paused; resolve after process + relay readiness. */
  start(version: string): Promise<void>;
  quiesce(): Promise<void>;
  resume(): Promise<void>;
  /** Resolve only after process death and proof that no orphan owns the daemon lock. */
  stop(): Promise<void>;
}

type Pending = { resolve: (reply: ControlReply) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };

/** A process driver, not a service installer. Paths must come from a verified runtime store. */
export class ProcessRuntimeHost implements RuntimeHost {
  private child?: ChildProcess;
  private launchId?: string;
  private token = '';
  private version = '';
  private live?: { computerId: string; features: string[] };
  get capabilities() { return this.ready ? this.live : undefined; }
  private state: 'stopped' | 'starting' | 'paused' | 'running' | 'draining' = 'stopped';
  private exited: Promise<void> = Promise.resolve();
  private pending = new Map<string, Pending>();
  private busy = false;
  get hasProcess(): boolean { return this.child !== undefined; }
  get ready(): boolean { return this.hasProcess && this.state !== 'starting'; }
  constructor(private readonly options: {
    resolveRuntime: (version: string) => Promise<{ entry: string; cwd: string; env?: NodeJS.ProcessEnv }>;
    /** Acquire/release the daemon's real ownership lock, not a PID existence check. */
    assertStopped: () => void | Promise<void>;
    launchJournal?: ChildLaunchJournal;
    startupTimeoutMs?: number;
    drainTimeoutMs?: number;
    commandTimeoutMs?: number;
    execArgv?: string[];
  }) {}

  private wait(id: string, timeout: number): Promise<ControlReply> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Daemon ${id === 'ready' ? 'readiness' : 'control'} timed out`));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
    });
  }

  private rejectPending(error: Error) {
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
    this.pending.clear();
  }

  private async exclusively(action: () => Promise<void>): Promise<void> {
    if (this.busy) throw new Error('Another process control operation is in progress');
    this.busy = true;
    try { await action(); } finally { this.busy = false; }
  }

  start(version: string): Promise<void> { return this.exclusively(() => this.startProcess(version)); }
  quiesce(): Promise<void> { return this.exclusively(() => this.quiesceProcess()); }
  resume(): Promise<void> { return this.exclusively(() => this.resumeProcess()); }
  stop(): Promise<void> { return this.exclusively(() => this.stopProcess()); }

  private async startProcess(version: string): Promise<void> {
    if (this.child) throw new Error('Previous daemon process has not exited');
    this.completeObservedLaunch();
    this.options.launchJournal?.assertChildExited();
    await this.options.assertStopped();
    const runtime = await this.options.resolveRuntime(version);
    if (!isAbsolute(runtime.entry) || !isAbsolute(runtime.cwd)) throw new Error('Runtime paths must be absolute');
    this.live = undefined;
    this.version = version;
    this.token = randomUUID();
    if (this.options.launchJournal) {
      // Commit before fork. A crash before PID recording leaves an unresolved
      // reservation, which a fresh supervisor must refuse rather than forget.
      const id = randomUUID();
      this.options.launchJournal.reserveChildLaunch(id);
      this.launchId = id;
    }
    this.state = 'starting';
    // Allow a cold boot and a relay retry within desktop's two-minute setup
    // window. Leave the last 15 seconds for compatibility and client presence.
    const ready = this.wait('ready', this.options.startupTimeoutMs ?? 105_000);
    // Attach the rejection handler before forking; synchronous fork failure also settles ready.
    void ready.catch(() => {});
    let child: ChildProcess;
    try {
      // fork forwards spawn options; the Node 20 type baseline omits windowsHide.
      const options: ForkOptions & Pick<SpawnOptions, 'windowsHide'> = { cwd: runtime.cwd, execPath: process.execPath,
        execArgv: this.options.execArgv ?? [], stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
        // Windows otherwise kills the child when its Node parent exits. Retain
        // inherited IPC so parent loss closes admission and drains active work.
        detached: process.platform === 'win32', windowsHide: true,
        // Keep the original opt-in for daemons restored during rollback.
        env: { ...process.env, ...runtime.env, LUCIDITY_SUPERVISOR_TOKEN: this.token,
          LUCIDITY_SUPERVISOR_CAPABILITIES: '1', LUCIDITY_SUPERVISOR_EXPANDED_FEATURES: '1' } };
      child = fork(runtime.entry, [], options);
    } catch (error) {
      this.state = 'stopped';
      this.rejectPending(new Error('Could not launch daemon process', { cause: error }));
      this.completeObservedLaunch();
      throw error;
    }
    this.child = child;
    this.exited = new Promise((resolve) => {
      // exit proves process death even if IPC/stdio never emit close after a
      // disconnect. close also covers spawn failure, which has no exit event.
      // Neither signal replaces the ownership-lock check in stopProcess.
      const died = () => {
        child.off('exit', died);
        child.off('close', died);
        this.child = undefined;
        this.state = 'stopped';
        this.rejectPending(new Error('Daemon exited before completing process control'));
        resolve();
      };
      child.once('exit', died);
      child.once('close', died);
    });
    child.on('error', (error) => { if (this.child === child) this.rejectPending(error); });
    child.on('message', (raw) => {
      const parsed = ControlReplySchema.safeParse(raw);
      if (!parsed.success || parsed.data.token !== this.token || parsed.data.version !== this.version) return;
      const reply = parsed.data;
      const id = reply.event === 'ready' && !reply.id ? 'ready' : reply.id;
      if (!id) return;
      const pending = this.pending.get(id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(id);
      if (reply.event === 'error') pending.reject(new Error(reply.message ?? 'Daemon process control failed'));
      else pending.resolve(reply);
    });
    if (this.launchId && child.pid !== undefined) this.options.launchJournal!.recordChildProcess(this.launchId, child.pid);
    const readiness = await ready;
    if (readiness.computerId && readiness.features) this.live = { computerId: readiness.computerId, features: readiness.features };
    if (!this.child) throw new Error('Daemon exited after readiness');
    this.state = 'paused';
  }

  private completeObservedLaunch(): void {
    if (this.child) throw Error('Cannot retire a live daemon launch');
    if (!this.launchId) return;
    this.options.launchJournal!.completeChildLaunch(this.launchId);
    this.launchId = undefined;
  }

  private async command(command: 'quiesce' | 'resume', timeout: number): Promise<void> {
    const child = this.child;
    if (!child?.connected) throw new Error('Daemon control channel is unavailable');
    const id = randomUUID();
    const result = this.wait(id, timeout);
    child.send({ protocol: 1, token: this.token, id, command }, (error) => {
      if (error) {
        const pending = this.pending.get(id);
        if (pending) { clearTimeout(pending.timer); this.pending.delete(id); pending.reject(error); }
      }
    });
    const reply = await result;
    if (reply.event !== (command === 'quiesce' ? 'quiescent' : 'resumed')) throw new Error('Unexpected process control reply');
  }

  private async quiesceProcess(): Promise<void> {
    if (!this.child || this.state === 'starting') throw new Error('Daemon is not ready to drain');
    this.state = 'draining';
    await this.command('quiesce', this.options.drainTimeoutMs ?? 10 * 60_000);
    this.state = 'paused';
  }

  private async resumeProcess(): Promise<void> {
    if (!this.child || this.state === 'starting') throw new Error('Daemon is not ready to resume');
    await this.command('resume', this.options.commandTimeoutMs ?? 10_000);
    this.state = 'running';
  }

  private async stopProcess(): Promise<void> {
    if (this.child) {
      if (this.state === 'running' || this.state === 'draining') throw new Error('Cannot stop an undrained daemon');
      if (this.child.connected) this.child.send({ protocol: 1, token: this.token, id: randomUUID(), command: 'shutdown' }, () => {});
      let timer: NodeJS.Timeout | undefined;
      try {
        await Promise.race([this.exited, new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Daemon process did not exit; refusing to switch versions')), this.options.commandTimeoutMs ?? 10_000);
        })]);
      } finally { clearTimeout(timer); }
    }
    this.completeObservedLaunch();
    this.options.launchJournal?.assertChildExited();
    await this.options.assertStopped();
  }
}
