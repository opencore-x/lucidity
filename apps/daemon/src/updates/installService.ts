import { mkdir, stat, lstat } from 'node:fs/promises';
import { join, resolve, win32 } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { CONFIG_DIR, LOGS_DIR, loadConfig } from '../config.js';
import { DaemonLease } from '../daemonLease.js';
import { readUpdateBootstrap } from './bootstrapConfig.js';
import { preparedDaemonRuntime } from './installer.js';
import { UpdateJournal } from './journal.js';
import { updateServicePlan, UPDATE_SERVICE_LABEL, UPDATE_SERVICE_UNIT, type ServiceCommand } from './servicePlan.js';
import { registerUpdateService } from './registerService.js';
import { acceptBootstrapCatalog, assertBootstrapRuntime } from './bootstrap.js';
import { withInstallationStore } from './installationStore.js';
export { registerUpdateService } from './registerService.js';

const execute = ({ command, args }: ServiceCommand) => {
  execFileSync(command, args, { stdio: 'pipe', timeout: 30_000, windowsHide: true });
};

export async function installUpdateService(configPath: string) {
  const config = readUpdateBootstrap(configPath);
  assertBootstrapRuntime(config);
  if (resolve(configPath) !== join(resolve(config.directory), 'bootstrap.json')) throw new Error('Install from the prepared bootstrap.json');
  loadConfig(); // Pairing must already have completed through ordinary setup.
  const runtime = await preparedDaemonRuntime(join(config.directory, 'runtimes'), config.release);
  if (!(await stat(join(runtime.cwd, 'dist/updateService.js'))).isFile()) throw new Error('Prepared package has no updater entry');
  const uid = process.getuid?.() ?? 0;
  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows';
  const userSid = process.platform === 'win32' ? execFileSync(win32.join(systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', '[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],
    { encoding: 'utf8', windowsHide: true, timeout: 10_000 }).trim() : undefined;
  const plan = updateServicePlan({ platform: process.platform, home: homedir(), node: process.execPath,
    supervisorEntry: join(runtime.cwd, 'dist/updateService.js'), configPath: resolve(configPath), logs: LOGS_DIR, uid, userSid, systemRoot });
  const loaded = (command: ServiceCommand) => { try { execute(command); return true; } catch { return false; } };
  if (process.platform === 'darwin' && loaded({ command: 'launchctl', args: ['print', `gui/${uid}/my.lucidity.daemon`] }))
    throw new Error('The existing Lucidity agent is loaded. Finish active work, stop its service, then use updates migrate.');
  if (process.platform === 'darwin') {
    const legacy = await lstat(join(homedir(), 'Library/LaunchAgents/my.lucidity.daemon.plist')).catch(error => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (legacy) throw new Error('A standalone service definition remains. Use updates migrate to preserve and transition it safely.');
  }
  const running = plan.exists ?? (process.platform === 'darwin'
    ? { command: 'launchctl', args: ['print', `gui/${uid}/${UPDATE_SERVICE_LABEL}`] }
    : { command: 'systemctl', args: ['--user', 'is-active', '--quiet', UPDATE_SERVICE_UNIT] });
  if (loaded(running)) throw new Error('The updater service is already registered or running; no replacement performed');
  const journal = new UpdateJournal(join(config.directory, 'journal'), { version: config.release.version, stateEpoch: config.release.stateEpoch, channel: config.channel });
  let lease: DaemonLease | undefined;
  try {
    await withInstallationStore(join(config.directory, 'runtimes'), 'managed', async store => {
    await store.inspect(config.release.version);
    lease = new DaemonLease(CONFIG_DIR);
    // Preparation and installation can happen days apart. Do not register a
    // withdrawn supervisor or reset a partially completed update transaction.
    const state = journal.read();
    if (state.pending || state.current.version !== config.release.version || state.current.stateEpoch !== config.release.stateEpoch)
      throw new Error('Existing updater state requires recovery or migration before service installation');
    await acceptBootstrapCatalog(config, journal);
    await mkdir(LOGS_DIR, { recursive: true, mode: 0o700 });
    await registerUpdateService(plan);
    });
  } finally { lease?.close(); journal.close(); }
  // The child rechecks the daemon ownership lock after this registration boundary.
  execute(plan.start);
  return plan.path;
}
