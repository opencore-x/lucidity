import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CONFIG_DIR, LOGS_DIR } from '../config.js';
import { readMetadata } from './installationStore.js';
import { upgradeBootstrap, rollbackBootstrap, BootstrapUpgradeSchema } from './bootstrapUpgrade.js';
import { updateServicePlan, UPDATE_SERVICE_LABEL } from './servicePlan.js';
import { UpdateBootstrapSchema } from './bootstrapConfig.js';
import { windowsBootstrapService } from './windowsBootstrapService.js';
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
  if (process.platform !== 'darwin') throw Error('Bootstrap service migration currently supports macOS and Windows');
  const uid = process.getuid!(), home = homedir();
  const options = {
    daemonDirectory: CONFIG_DIR,
    servicePath: join(home, 'Library/LaunchAgents', `${UPDATE_SERVICE_LABEL}.plist`),
    async assertUnloaded() {
      for (const label of [UPDATE_SERVICE_LABEL, 'my.lucidity.daemon']) {
        try { await promisify(execFile)('/bin/launchctl', ['print', `gui/${uid}/${label}`], { timeout: 10_000 }); }
        catch (error) {
          if (/Could not find service/i.test(String((error as { stderr?: string }).stderr))) continue;
          throw error;
        }
        throw Error('Finish active work and unload the Lucidity service before migrating its bootstrap. No service was stopped.');
      }
    },
    definition: (node: string, supervisorEntry: string, configPath: string) => updateServicePlan({
      platform: 'darwin', home, node, supervisorEntry, configPath, logs: LOGS_DIR, uid,
    }).contents,
  };
  if (rollback) return { configPath: await rollbackBootstrap(path, options) };
  return upgradeBootstrap(await readMetadata(path), options);
}
