import { mkdir, stat, lstat } from 'node:fs/promises';
import { join, resolve, win32 } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { CONFIG_DIR, LOGS_DIR, loadConfig } from '../config.js';
import { DaemonLease } from '../daemonLease.js';
import { readUpdateBootstrap } from './bootstrapConfig.js';
import { preparedDaemonRuntime } from './installer.js';
import { UpdateJournal } from './journal.js';
import { updateServicePlan, type ServiceCommand } from './servicePlan.js';
import { assertMacJobsAbsent } from './macBootstrapService.js';
import { assertWindowsTaskAbsent } from './windowsBootstrapService.js';
import { assertLinuxUpdaterAbsent } from './linuxServiceInspection.js';
import { registerUpdateService } from './registerService.js';
import { acceptBootstrapCatalog, assertBootstrapRuntime } from './bootstrap.js';
import { withInstallationStore } from './installationStore.js';
import { desktopServiceRegistration } from './desktopServiceRegistration.js';
import { retainedSupervisorNode } from './bundledRuntime.js';
export { registerUpdateService } from './registerService.js';

const execute = ({ command, args }: ServiceCommand) => {
  execFileSync(command, args, { stdio: 'pipe', timeout: 30_000, windowsHide: true });
};

export async function installUpdateService(configPath: string, options: { desktop?: boolean } = {}) {
  const config = readUpdateBootstrap(configPath);
  assertBootstrapRuntime(config);
  if (resolve(configPath) !== join(resolve(config.directory), 'bootstrap.json')) throw new Error('Install from the prepared bootstrap.json');
  loadConfig(); // Pairing must already have completed through ordinary setup.
  const runtime = await preparedDaemonRuntime(join(config.directory, 'runtimes'), config.release);
  if (!(await stat(join(runtime.cwd, 'dist/updateService.js'))).isFile()) throw new Error('Prepared package has no updater entry');
  const uid = process.getuid?.() ?? 0;
  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows';
  const powershell = win32.join(systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const userSid = process.platform === 'win32' ? execFileSync(powershell,
    ['-NoProfile', '-NonInteractive', '-Command', '[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],
    { encoding: 'utf8', windowsHide: true, timeout: 10_000 }).trim() : undefined;
  const node = options.desktop ? await retainedSupervisorNode(config) : process.execPath;
  const supervisorEntry = join(runtime.cwd, 'dist/updateService.js');
  const plan = updateServicePlan({ platform: process.platform, home: homedir(), node,
    supervisorEntry, configPath: resolve(configPath), logs: LOGS_DIR, uid, userSid, systemRoot });
  const inspectDesktop = () => desktopServiceRegistration({
    platform: process.platform, home: homedir(), uid, plan, args: [node, supervisorEntry, configPath],
    powershell, taskName: userSid ? `Lucidity-Updater-${userSid}` : undefined,
  });
  const assertAbsent = async () => {
    if (process.platform === 'darwin') return assertMacJobsAbsent(uid);
    if (process.platform === 'win32') return assertWindowsTaskAbsent(
      powershell, `Lucidity-Updater-${userSid}`);
    return assertLinuxUpdaterAbsent();
  };
  if (options.desktop) {
    const existing = await inspectDesktop();
    if (existing.registered && !existing.start.length) return plan.path;
  } else await assertAbsent();
  if (!options.desktop && process.platform === 'darwin') {
    const legacy = await lstat(join(homedir(), 'Library/LaunchAgents/my.lucidity.daemon.plist')).catch(error => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (legacy) throw new Error('A standalone service definition remains. Use updates migrate to preserve and transition it safely.');
  }
  const journal = new UpdateJournal(join(config.directory, 'journal'), { version: config.release.version, stateEpoch: config.release.stateEpoch, channel: config.channel });
  let lease: DaemonLease | undefined;
  try {
    await withInstallationStore(join(config.directory, 'runtimes'), 'managed', async store => {
      await store.inspect(config.release.version);
      lease = new DaemonLease(CONFIG_DIR);
      if (options.desktop && (await inspectDesktop()).registered) {
        await mkdir(LOGS_DIR, { recursive: true, mode: 0o700 });
        return;
      }
      // Preparation and installation can happen days apart. Do not register a
      // withdrawn supervisor or reset a partially completed update transaction.
      const state = journal.read();
      if (state.pending || state.current.version !== config.release.version || state.current.stateEpoch !== config.release.stateEpoch)
        throw new Error('Existing updater state requires recovery or migration before service installation');
      await acceptBootstrapCatalog(config, journal);
      if (options.desktop) {
        if ((await inspectDesktop()).registered) return;
      } else await assertAbsent();
      await mkdir(LOGS_DIR, { recursive: true, mode: 0o700 });
      await registerUpdateService(plan);
    });
  } finally { lease?.close(); journal.close(); }
  // The child rechecks the daemon ownership lock after this registration boundary.
  if (options.desktop) {
    const registration = await inspectDesktop();
    for (const command of registration.start) execute(command);
  } else execute(plan.start);
  return plan.path;
}
