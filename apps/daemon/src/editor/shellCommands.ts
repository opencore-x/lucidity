import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';
import type { ShellCommand, ShellReceipt } from '@lucidity/shared';
import type { RuntimeStore } from '../runtimeStore.js';
import type { WorkAdmission } from '../updates/admission.js';

const LIMIT = 16_000;
type Saved = ShellCommand & { cwd: string; revision: string };
interface Running { scope: string; record: Saved; child: ChildProcess; leave(): void; flush?: ReturnType<typeof setTimeout>; kill?: ReturnType<typeof setTimeout> }

/** Commands belong to the computer, not a provider session or renderer lifetime. */
export class ShellCommands {
  private active = new Map<string, Running>();
  private closed = false;
  constructor(private readonly store: RuntimeStore, private readonly admission?: WorkAdmission) {}
  private bucket(scope: string) { return `editor-shell:${scope}`; }
  hasRunning(scope: string) { return [...this.active.values()].some(entry => entry.scope === scope); }
  private save(entry: Running) { this.store.set(this.bucket(entry.scope), entry.record.id, entry.record); }
  list(scope: string, revision: string): ShellCommand[] {
    return this.store.list<Saved>(this.bucket(scope)).filter(record => record.revision === revision).map(record => {
      const live = this.active.get(record.id);
      if (live?.scope === scope) return { ...live.record };
      if (record.state === 'running' || record.state === 'stopping') {
        record = { ...record, state: 'interrupted', finishedAt: Date.now() };
        this.store.set(this.bucket(scope), record.id, record);
      }
      return record;
    }).sort((a, b) => a.startedAt - b.startedAt).slice(-20);
  }
  receipt(scope: string, cwd: string, revision: string, id: string, command: string): ShellReceipt {
    if (!this.store.writable) return { state: 'unavailable', id, revision };
    const owner = this.store.get<string>('editor-shell-owners', id);
    if (owner && owner !== scope) return { state: 'conflict', id, revision };
    let saved = this.store.get<Saved>(this.bucket(scope), id);
    if (!saved) return { state: 'missing', id, revision };
    if (saved.command !== command || saved.cwd !== cwd || saved.revision !== revision)
      return { state: 'conflict', id, revision };
    const live = this.active.get(id);
    if (live?.scope === scope) saved = { ...live.record };
    else if (saved.state === 'running' || saved.state === 'stopping') {
      saved = { ...saved, state: 'interrupted', finishedAt: Date.now() };
      this.store.set(this.bucket(scope), id, saved);
    }
    return { state: 'recorded', id, revision, command: saved };
  }
  start(scope: string, cwd: string, revision: string, id: string, command: string): ShellCommand {
    if (this.closed) throw new Error('The computer is shutting down.');
    const owner = this.store.get<string>('editor-shell-owners', id);
    if (owner && owner !== scope) throw new Error('This command ID belongs to another workspace.');
    const previous = this.store.get<Saved>(this.bucket(scope), id);
    if (previous) {
      if (previous.command !== command || previous.cwd !== cwd || previous.revision !== revision)
        throw new Error('This command ID already belongs to different input.');
      const receipt = this.receipt(scope, cwd, revision, id, command);
      if (receipt.state !== 'recorded') throw new Error('Command receipt is unavailable.');
      return receipt.command;
    }
    if (this.active.has(id)) throw new Error('This command ID belongs to another workspace.');
    if (this.hasRunning(scope)) throw new Error('Stop or finish the current shell command first.');
    if (this.active.size >= 8) throw new Error('Eight shell commands are already running. Stop one first.');
    const leave = this.admission?.enter() ?? (() => {});
    const record: Saved = { id, command, cwd, revision, output: '', state: 'running', startedAt: Date.now(), truncated: false };
    let entry: Running | undefined;
    try {
      // Save the receipt before launching. An uncertain retry must never execute twice.
      this.store.transaction(() => {
        this.store.set('editor-shell-owners', id, scope);
        this.store.set(this.bucket(scope), id, record);
      });
      const shell = process.platform === 'win32' ? 'powershell.exe' : process.env.SHELL || '/bin/sh';
      const env: NodeJS.ProcessEnv = { ...process.env, TERM: 'dumb', NO_COLOR: '1' };
      delete env.ELECTRON_RUN_AS_NODE;
      const child = spawn(shell, process.platform === 'win32' ? ['-NoProfile', '-NonInteractive', '-Command', command] : ['-l', '-c', command],
        { cwd, env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
      entry = { scope, record, child, leave };
      this.active.set(id, entry);
      const current = entry;
      const append = (text: string) => {
        if (this.closed) return;
        const output = stripVTControlCharacters(current.record.output + text);
        current.record.truncated ||= output.length > LIMIT;
        current.record.output = output.slice(-LIMIT);
        if (!current.flush) current.flush = setTimeout(() => { current.flush = undefined; this.save(current); }, 200);
      };
      child.stdout!.setEncoding('utf8').on('data', append);
      child.stderr!.setEncoding('utf8').on('data', append);
      child.on('error', error => append(`\n${error.message}\n`));
      child.once('close', code => {
        clearTimeout(current.flush); clearTimeout(current.kill);
        current.record.state = current.record.state === 'stopping' ? 'cancelled' : code === 0 ? 'done' : 'failed';
        current.record.exitCode = code; current.record.finishedAt = Date.now();
        this.active.delete(id); this.save(current); leave();
      });
      return { ...record };
    } catch (error) {
      if (entry) this.signal(entry, 'SIGKILL');
      record.state = 'failed'; record.finishedAt = Date.now(); record.output = String(error);
      this.store.set(this.bucket(scope), id, record); leave();
      throw error;
    }
  }
  private signal(entry: Running, signal: NodeJS.Signals) {
    if (!entry.child.pid) return;
    if (process.platform === 'win32') {
      execFile('taskkill', ['/pid', String(entry.child.pid), '/T', '/F'], () => {});
    } else {
      try { process.kill(-entry.child.pid, signal); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
    }
  }
  stop(scope: string, id: string): void {
    const entry = this.active.get(id);
    if (!entry || entry.scope !== scope) return;
    if (entry.record.state === 'stopping') return;
    entry.record.state = 'stopping'; this.save(entry);
    this.signal(entry, 'SIGTERM');
    entry.kill = setTimeout(() => this.signal(entry, 'SIGKILL'), 1500);
    entry.kill.unref();
  }
  close(): void {
    this.closed = true;
    for (const entry of this.active.values()) {
      clearTimeout(entry.flush); clearTimeout(entry.kill);
      entry.child.removeAllListeners('close');
      entry.child.stdout?.removeAllListeners('data'); entry.child.stderr?.removeAllListeners('data');
      this.signal(entry, 'SIGKILL');
      entry.record.state = 'interrupted'; entry.record.finishedAt = Date.now();
      this.save(entry); entry.leave();
    }
    this.active.clear();
  }
}
