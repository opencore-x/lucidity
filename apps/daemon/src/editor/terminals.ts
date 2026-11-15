import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { chmod, stat } from 'node:fs/promises';
import path from 'node:path';
import type { IPty, IPtyForkOptions, IWindowsPtyForkOptions } from 'node-pty';
import type { TerminalOutput } from '@lucidity/shared';
import type { WorkAdmission } from '../updates/admission.js';

type Spawn = (shell: string, args: string[], options: IPtyForkOptions | IWindowsPtyForkOptions) => IPty;
type Kind = 'shell' | 'run';
interface Entry {
  process: IPty; generation: string; cwd: string; output: string;
  cursor: number; running: boolean; exitCode?: number;
  leave(): void;
}
const MAX_SESSIONS = 16, MAX_OUTPUT = 200_000, READ_CHUNK = 64_000;

export async function prepareTerminalHelper(): Promise<void> {
  if (process.platform !== 'darwin') return;
  // The pinned 1.1.0 macOS prebuild omits the helper's executable bit. Repair
  // only this package-owned helper; never rebuild or alter the user's shell.
  const root = path.dirname(createRequire(import.meta.url).resolve('node-pty/package.json'));
  for (const relative of [`prebuilds/darwin-${process.arch}/spawn-helper`, 'build/Release/spawn-helper']) {
    const helper = path.join(root, relative);
    try { if (!((await stat(helper)).mode & 0o111)) await chmod(helper, 0o755); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
}

/** Pty lifetime belongs to the daemon. Reading output never creates a shell;
 * reconnects use a cursor, and a new process rejects old keyboard input. */
export class WorkspaceTerminals {
  private entries = new Map<string, Entry>();
  private spawn?: Spawn;
  private closed = false;
  constructor(private readonly options: { spawn?: Spawn; shell?: string; admission?: WorkAdmission } = {}) { this.spawn = options.spawn; }
  private key(id: string, kind: Kind): string { return JSON.stringify([id, kind]); }
  hasRunning(id: string): boolean { return ['shell', 'run'].some((kind) => this.entries.get(this.key(id, kind as Kind))?.running); }
  assertWorkspace(id: string, cwd: string, kind: Kind): void {
    const entry = this.entries.get(this.key(id, kind));
    if (entry && entry.cwd !== cwd) throw new Error('The workspace moved after this terminal started. Exit its shell on the paired computer before continuing.');
  }
  read(id: string, kind: Kind, generation?: string, cursor?: number): TerminalOutput {
    const entry = this.entries.get(this.key(id, kind));
    if (!entry) return { output: '', running: false, generation: '', cursor: 0, reset: true, truncated: false };
    const earliest = entry.cursor - entry.output.length;
    const reset = generation !== entry.generation || cursor === undefined || cursor < earliest || cursor > entry.cursor;
    const start = reset ? Math.max(earliest, entry.cursor - READ_CHUNK) : cursor;
    const end = Math.min(entry.cursor, start + READ_CHUNK);
    return { output: entry.output.slice(start - earliest, end - earliest), running: entry.running, exitCode: entry.exitCode,
      generation: entry.generation, cursor: end, reset, truncated: reset && start > 0 };
  }
  async open(id: string, cwd: string, cols: number, rows: number, kind: Kind): Promise<TerminalOutput> {
    const current = this.entries.get(this.key(id, kind));
    if (current && current.cwd !== cwd) throw new Error('This workspace moved. Stop its existing terminal before opening another.');
    if (!current && kind === 'shell') await this.start(id, cwd, cols, rows, kind);
    return this.read(id, kind);
  }
  private append(entry: Entry, data: string): void {
    entry.cursor += data.length; entry.output = (entry.output + data).slice(-MAX_OUTPUT);
  }
  private async start(id: string, cwd: string, cols: number, rows: number, kind: Kind, command?: string): Promise<void> {
    if (this.closed) throw new Error('The computer is shutting down.');
    const key = this.key(id, kind);
    if (this.entries.get(key)?.running) throw new Error('This terminal is already running.');
    const leave = this.options.admission?.enter() ?? (() => {});
    let retained = false;
    try {
    if (!this.spawn) {
      try { await prepareTerminalHelper(); this.spawn = (await import('node-pty')).spawn; }
      catch { throw new Error('Terminal support is unavailable. Reinstall Lucidity on the paired computer to restore its native terminal component.'); }
    }
    // A concurrent open may have completed while the native module loaded.
    if (this.closed) throw new Error('The computer is shutting down.');
    if (this.entries.get(key)?.running) return;
    if (!this.entries.has(key) && this.entries.size >= MAX_SESSIONS) {
      const idle = [...this.entries].find(([, entry]) => !entry.running);
      if (!idle) throw new Error('Sixteen terminals are active. Exit one before starting another.');
      this.entries.delete(idle[0]);
    }
    // node-pty 1.1.0 omits the final PATH component when resolving Windows shells.
    const shell = this.options.shell ?? (process.platform === 'win32'
      ? path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
      : process.env.SHELL || '/bin/sh');
    const args = process.platform === 'win32' ? command ? ['-NoProfile', '-Command', command] : ['-NoProfile']
      : command ? ['-l', '-c', command] : ['-l'];
    const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined));
    delete env.ELECTRON_RUN_AS_NODE;
    const process_ = this.spawn(shell, args, { cwd, cols, rows, env: { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor' }, name: 'xterm-256color' });
    const entry: Entry = { process: process_, generation: randomUUID(), cwd, output: '', cursor: 0, running: true, leave };
    retained = true;
    this.entries.set(key, entry);
    if (command) this.append(entry, `$ ${command}\r\n\r\n`);
    process_.onData((data) => { if (this.entries.get(key) === entry) this.append(entry, data); });
    process_.onExit(({ exitCode }) => {
      entry.leave();
      if (this.entries.get(key) !== entry) return;
      entry.running = false; entry.exitCode = exitCode;
      this.append(entry, `\r\n[${kind === 'run' ? 'Run' : 'Shell'} exited: ${exitCode}]\r\n`);
    });
    } finally { if (!retained) leave(); }
  }
  write(id: string, kind: Kind, generation: string, data: string): void {
    const entry = this.entries.get(this.key(id, kind));
    if (!entry?.running || entry.generation !== generation) throw new Error('This terminal changed or exited. Reopen it before typing.');
    entry.process.write(data);
  }
  resize(id: string, kind: Kind, generation: string, cols: number, rows: number): void {
    const entry = this.entries.get(this.key(id, kind));
    if (entry?.running && entry.generation === generation) entry.process.resize(cols, rows);
  }
  async restart(id: string, cwd: string, cols: number, rows: number): Promise<TerminalOutput> {
    await this.start(id, cwd, cols, rows, 'shell'); return this.read(id, 'shell');
  }
  async run(id: string, cwd: string, command: string): Promise<TerminalOutput> {
    if (!command.trim()) throw new Error('Set a Run command first.');
    await this.start(id, cwd, 100, 24, 'run', command); return this.read(id, 'run');
  }
  stopRun(id: string): void { const entry = this.entries.get(this.key(id, 'run')); if (entry?.running) entry.process.kill(); }
  close(): void {
    this.closed = true;
    for (const entry of this.entries.values()) {
      try { if (entry.running) entry.process.kill(); }
      catch { /* A process can exit before its native exit callback arrives. */ }
      finally { entry.leave(); }
    }
    this.entries.clear();
  }
}
