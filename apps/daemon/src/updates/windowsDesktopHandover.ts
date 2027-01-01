import { execFile } from 'node:child_process';
import { win32 as path } from 'node:path';
import { promisify } from 'node:util';
import { assertBootstrapRuntime } from './bootstrap.js';
import type { UpdateBootstrap } from './bootstrapConfig.js';
import { retainedSupervisorNode } from './bundledRuntime.js';
import { desktopServiceRegistration } from './desktopServiceRegistration.js';
import { preparedDaemonRuntime } from './installer.js';
import { assertPrivateControlPath } from './privateControlPath.js';
import { windowsUpdateServicePlan } from './windowsService.js';

const execute = promisify(execFile);
const native = {
  async sid(powershell: string) {
    const { stdout } = await execute(powershell, ['-NoProfile', '-NonInteractive', '-Command',
      '[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value'], {
      timeout: 10_000, windowsHide: true, maxBuffer: 1024,
    });
    return stdout.trim();
  },
  path: assertPrivateControlPath,
  runtime: preparedDaemonRuntime,
  verifyBundle: retainedSupervisorNode,
  registration: desktopServiceRegistration,
};

type Supervisor = {
  platform: string; arch: string; home: string; daemonDirectory: string;
  configPath: string; entry: string | undefined; node: string; systemRoot: string | undefined;
};

/** Ordinary npm/service launches never opt in. Only a Windows Desktop bundle
 * running as the registered updater for this login may publish the existing
 * owner-only local control. No input flag or bootstrap field enables handover. */
export async function enableWindowsDesktopHandover(config: UpdateBootstrap, host: Supervisor,
  enable: () => Promise<void>, ops = native) {
  if (host.platform !== 'win32' || host.arch !== 'x64' || !config.bundledRuntime) return;
  const daemonDirectory = path.join(host.home, '.lucidity');
  const managed = path.join(daemonDirectory, 'managed');
  const bundle = path.join(daemonDirectory, 'desktop-bootstrap', config.bundledRuntime.manifestSha256);
  const store = path.join(managed, 'runtimes');
  if (host.daemonDirectory !== daemonDirectory || config.directory !== managed ||
      host.configPath !== path.join(managed, 'bootstrap.json') || config.bundledRuntime.directory !== bundle ||
      host.node !== path.join(bundle, 'node.exe') ||
      host.entry !== path.join(store, config.release.version, 'runtime', 'dist', 'updateService.js')) return;
  if (!host.systemRoot || !path.isAbsolute(host.systemRoot) || path.normalize(host.systemRoot) !== host.systemRoot)
    throw Error('Expected the Windows system directory');
  assertBootstrapRuntime(config, 'win32-x64');
  await ops.path(daemonDirectory, true, true);
  await ops.path(managed, true, true);
  await ops.path(host.configPath, false, true);
  await ops.path(bundle, true, true);
  await ops.path(host.entry, false, true);
  const runtime = await ops.runtime(store, config.release);
  if (path.join(runtime.cwd, 'dist', 'updateService.js') !== host.entry ||
      await ops.verifyBundle(config, host.entry) !== host.node) throw Error('Installed Windows supervisor identity differs');

  const powershell = path.join(host.systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const userSid = await ops.sid(powershell);
  const plan = windowsUpdateServicePlan({ home: host.home, node: host.node, supervisorEntry: host.entry,
    configPath: host.configPath, logs: path.join(daemonDirectory, 'logs'), userSid, systemRoot: host.systemRoot });
  for (const file of [plan, ...(plan.supportFiles ?? [])]) {
    const info = await ops.path(file.path, false, true);
    if (info.size !== Buffer.byteLength(file.contents, file.encoding ?? 'utf8'))
      throw Error('Expected a bounded saved Windows task definition');
  }
  const task = await ops.registration({ platform: host.platform, home: host.home, uid: 0, plan,
    args: [host.node, host.entry, host.configPath], powershell, taskName: `Lucidity-Updater-${userSid}` });
  if (!task.registered || task.start.length) throw Error('Expected the matching Windows task to be enabled and running');
  await enable();
}
