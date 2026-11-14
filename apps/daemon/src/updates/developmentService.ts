import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile, rename, rm, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { reloadAgentService } from '../install.js';
import { DaemonLease } from '../daemonLease.js';
import { InstallationStore, owned, readMetadata, inside } from './installationStore.js';
import { installationReferences } from './installationReferences.js';
import type { DevelopmentService } from './developmentRefresh.js';
const exec = promisify(execFile);
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
type Reply = { protocol: number; pid: number; ready: boolean; owned: boolean; accepting: boolean; active: number };

/** macOS transport for the existing standalone service. It preserves plist fields
 * and user configuration; only the selected package and activation environment change. */
export function developmentService(store: InstallationStore, options: { home?: string; extraFiles?: string[];
  execute?: (command: string, args: string[]) => Promise<string>; fetch?: typeof fetch; reload?: typeof reloadAgentService } = {}): DevelopmentService {
  if (process.platform !== 'darwin') throw new Error('Development service refresh currently supports macOS launchd');
  const home = options.home ?? homedir(), config = join(home, '.lucidity');
  const plist = join(home, 'Library/LaunchAgents/my.lucidity.daemon.plist');
  const domain = `gui/${process.getuid!()}`, label = `${domain}/my.lucidity.daemon`;
  const run = options.execute ?? (async (cmd: string, args: string[]) => (await exec(cmd, args, { timeout: 15_000, maxBuffer: 1024 * 1024 })).stdout);
  const request = options.fetch ?? fetch;
  async function definition() {
    await owned(plist, false);
    const raw = await readFile(plist);
    const value = JSON.parse(await run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plist]));
    if (!raw.equals(await readFile(plist))) throw new Error('Service definition changed while reading');
    const entry = value.ProgramArguments?.[1];
    if (value.Label !== 'my.lucidity.daemon' || typeof entry !== 'string' || !inside(store.root, entry))
      throw new Error('Standalone service does not select this installation store');
    const slot = entry.slice(store.root.length + 1).split('/')[0]!;
    if (entry !== join(store.slot(slot), store.packageRelative(), 'dist/index.js')) throw new Error('Unexpected daemon entry path');
    return { value, entry, slot, raw };
  }
  async function endpoint() {
    const settings = await readMetadata<{ chatPort?: number }>(join(config, 'config.json'));
    const port = settings.chatPort ?? 4849;
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid local daemon port');
    return { port, url: `http://127.0.0.1:${port}` };
  }
  async function inspect() {
    const selected = await definition(); let job;
    try { job = await run('/bin/launchctl', ['print', label]); }
    catch (error) {
      if (/could not find service/i.test(String((error as { stderr?: string }).stderr))) return { slot: selected.slot, loaded: false, healthy: false };
      throw error;
    }
    const pid = Number(job.match(/^\s*pid = (\d+)/m)?.[1]);
    if (!pid) return { slot: selected.slot, loaded: true, healthy: false };
    let healthy = false;
    try {
      const { port, url } = await endpoint();
      const command = await run('/bin/ps', ['-p', String(pid), '-o', 'command=']);
      const listeners = await run('lsof', ['-n', '-P', '-a', '-p', String(pid), `-iTCP:${port}`, '-sTCP:LISTEN', '-t']);
      const response = await request(`${url}/health`, { signal: AbortSignal.timeout(2000) });
      healthy = command.includes(selected.entry) && listeners.trim().split('\n').includes(String(pid)) && response.ok && (await response.json() as { ok?: boolean }).ok === true;
    } catch { /* Not ready yet; never infer health from a service registration alone. */ }
    return { slot: selected.slot, loaded: true, healthy, pid };
  }
  async function command(action: string, nonce: string): Promise<Reply> {
    const { url } = await endpoint();
    const token = (await readFile(join(config, 'chat-token'), 'utf8')).trim();
    const response = await request(`${url}/maintenance`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, nonce }), signal: AbortSignal.timeout(5000) });
    if (response.status === 404) throw new Error('This legacy daemon cannot prove a safe drain. Candidate is prepared; finish work and stop the standalone service once, then run daemon:reload --activate. No restart was attempted.');
    if (!response.ok) throw new Error('Development admission request was refused');
    const reply = await response.json() as Reply;
    if (reply.protocol !== 1 || !Number.isInteger(reply.pid) || !Number.isInteger(reply.active) || reply.active < 0 ||
        typeof reply.ready !== 'boolean' || typeof reply.owned !== 'boolean' || typeof reply.accepting !== 'boolean')
      throw new Error('Invalid development admission reply');
    const live = await inspect();
    if (reply.pid !== live.pid) throw new Error('Admission reply belongs to another service process');
    return reply;
  }
  async function recovering(slot: string, nonce: string) {
    const state = await readMetadata<{ pending?: { candidate: string; nonce: string; phase: string } }>(join(store.metadata, 'development.json'));
    return state.pending?.candidate === slot && state.pending.nonce === nonce && state.pending.phase !== 'prepared';
  }
  async function resume(nonce: string) {
    const selected = await definition();
    const hasControl = await readFile(join(store.slot(selected.slot), store.packageRelative(), 'dist/updates/developmentAdmission.js')).then(() => true, () => false);
    if (!hasControl) return; // Restored historical daemon has no startup pause contract.
    const status = await command('status', nonce);
    if (status.accepting && status.ready) return; // Recover a lost resume reply.
    await command('release', nonce);
  }
  return {
    inspect, references: () => installationReferences(store.root, { home, extraFiles: options.extraFiles }), resume,
    async quiesce(nonce) {
      const initial = await inspect();
      if (!initial.loaded) return;
      for (let i = 0; i < 1440; i++) {
        let reply: Reply;
        try { reply = await command('acquire', nonce); }
        catch (error) {
          if (!await recovering(initial.slot, nonce)) throw error;
          // No endpoint can acknowledge a dead candidate. The existing daemon
          // ownership lease proves absence; activation reacquires it before switching.
          const absent = new DaemonLease(config); absent.close(); return;
        }
        if (reply.pid !== initial.pid || !reply.owned || reply.accepting) throw new Error('Lost development drain ownership');
        if (reply.active === 0) return;
        await delay(5000);
      }
      throw new Error('Development refresh timed out waiting for admitted work; no restart attempted');
    },
    async activate(slot, nonce) {
      const selected = await definition();
      const runtime = await store.inspect(slot);
      const live = await inspect();
      await store.assertLocked();
      let absence: DaemonLease | undefined;
      if (live.loaded) {
        try {
          const reply = await command('acquire', nonce);
          if (!reply.owned || reply.accepting || reply.active !== 0) throw new Error('Daemon is not drained');
        } catch (error) {
          if (!await recovering(live.slot, nonce)) throw error;
          absence = new DaemonLease(config);
        }
      } else absence = new DaemonLease(config);
      selected.value.ProgramArguments[1] = join(runtime.packagePath, 'dist/index.js');
      selected.value.EnvironmentVariables = { ...selected.value.EnvironmentVariables,
        LUCIDITY_DEVELOPMENT_NONCE: nonce, LUCIDITY_DEVELOPMENT_SLOT: slot };
      const temporary = `${plist}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify(selected.value), { flag: 'wx', mode: 0o600, flush: true });
        await run('/usr/bin/plutil', ['-convert', 'xml1', temporary]);
        if (!selected.raw.equals((await definition()).raw)) throw new Error('Service definition changed before activation');
        await rename(temporary, plist);
        (options.reload ?? reloadAgentService)(domain, () => { absence?.close(); absence = undefined; });
      } finally { absence?.close(); await rm(temporary, { force: true }); }
      // Preserve custom launchers; update only the existing simple Lucidity wrapper.
      const wrapper = join(home, '.local/bin/lucidity');
      try {
        await owned(wrapper, false);
        const text = await readFile(wrapper, 'utf8');
        const oldCli = selected.entry.replace(/dist\/index\.js$/, 'bin/lucidity.js');
        if (text.startsWith('#!/bin/sh\nexec ') && text.includes(oldCli)) {
          await mkdir(dirname(wrapper), { recursive: true });
          const temp = `${wrapper}.${randomUUID()}.tmp`;
          try { await writeFile(temp, text.replace(oldCli, join(runtime.packagePath, 'bin/lucidity.js')), { flag: 'wx', mode: 0o755, flush: true }); await rename(temp, wrapper); }
          finally { await rm(temp, { force: true }); }
        }
      } catch (error) { console.error('[refresh] CLI launcher retained:', (error as Error).message); }
    },
    async verify(slot, nonce, legacyRollback = false) {
      const state = await readMetadata<{ active?: string; pending?: { candidate: string; previous?: string } }>(join(store.metadata, 'development.json'));
      const alreadyCommitted = state.active === slot && !state.pending || state.pending?.candidate === slot && state.pending.previous === slot;
      let consecutive = 0; const deadline = Date.now() + 60_000;
      for (let i = 0; i < 120 && Date.now() < deadline; i++) {
        const live = await inspect();
        if (live.slot !== slot) throw new Error('Another installation replaced the activation candidate');
        let ready = false;
        if (live.healthy) {
          try { const reply = await command('status', nonce); ready = reply.ready &&
            (reply.owned && !reply.accepting && reply.active === 0 || alreadyCommitted && reply.accepting); }
          catch (error) { if (legacyRollback && /legacy daemon/.test((error as Error).message)) ready = true; }
        }
        if (ready && ++consecutive >= 3) return;
        if (!ready) consecutive = 0;
        await delay(500);
      }
      throw new Error('Candidate failed process, local gateway or relay readiness verification');
    },
  };
}
