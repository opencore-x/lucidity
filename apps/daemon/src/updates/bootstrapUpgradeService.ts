import { homedir } from 'node:os';
import { join } from 'node:path';
import { CONFIG_DIR, LOGS_DIR } from '../config.js';
import { readMetadata } from './installationStore.js';
import { upgradeBootstrap, rollbackBootstrap, BootstrapUpgradeSchema } from './bootstrapUpgrade.js';
import { updateServicePlan, UPDATE_SERVICE_LABEL } from './servicePlan.js';
import { UpdateBootstrapSchema } from './bootstrapConfig.js';
import { linuxBootstrapService } from './linuxBootstrapService.js';
import { windowsBootstrapService } from './windowsBootstrapService.js';
import { assertMacJobsAbsent } from './macBootstrapService.js';
import { z } from 'zod';

/** Explicitly prepares an unregistered service; never stops or registers a job. */
export async function migrateBootstrapService(path: string, rollback = false) {
  if (process.platform === 'win32') {
    const input = await readMetadata(path);
    const config = rollback ? z.object({ oldConfig: UpdateBootstrapSchema }).parse(input).oldConfig
      : BootstrapUpgradeSchema.parse(input).candidate;
    const options = await windowsBootstrapService({ home: homedir(), directory: config.directory,
      logs: LOGS_DIR, daemonDirectory: CONFIG_DIR, systemRoot: process.env.SystemRoot ?? 'C:\\Windows' });
    if (rollback) return { configPath: await rollbackBootstrap(path, options) };
    return upgradeBootstrap(input, options);
  }
  if (process.platform === 'linux') {
    const input = await readMetadata(path);
    const config = rollback ? z.object({ oldConfig: UpdateBootstrapSchema }).parse(input).oldConfig
      : BootstrapUpgradeSchema.parse(input).candidate;
    const options = linuxBootstrapService({ home: homedir(), directory: config.directory,
      logs: LOGS_DIR, daemonDirectory: CONFIG_DIR });
    if (rollback) return { configPath: await rollbackBootstrap(path, options), servicePath: options.servicePath };
    return { ...await upgradeBootstrap(input, options), servicePath: options.servicePath };
  }
  if (process.platform !== 'darwin') throw Error('Bootstrap service migration supports macOS, Windows and systemd Linux');
  const uid = process.getuid!(), home = homedir();
  const options = {
    daemonDirectory: CONFIG_DIR,
    servicePath: join(home, 'Library/LaunchAgents', `${UPDATE_SERVICE_LABEL}.plist`),
    assertUnloaded: () => assertMacJobsAbsent(uid),
    definition: (node: string, supervisorEntry: string, configPath: string) => updateServicePlan({
      platform: 'darwin', home, node, supervisorEntry, configPath, logs: LOGS_DIR, uid,
    }).contents,
  };
  if (rollback) return { configPath: await rollbackBootstrap(path, options) };
  return upgradeBootstrap(await readMetadata(path), options);
}
