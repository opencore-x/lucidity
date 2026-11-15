import { execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { promisify } from 'node:util';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { CONFIG_DIR } from '../config.js';
import { readUpdateBootstrap } from './bootstrapConfig.js';
import { prepareUpdateBootstrap } from './bootstrap.js';
import { installUpdateService } from './installService.js';
import { migrateStandalone } from './migration.js';

export async function migrateUpdateService(input: string) {
  if (process.platform !== 'darwin') throw new Error('Standalone service migration currently supports macOS. Other platforms need their existing service stopped and reviewed before managed installation.');
  const configPath = resolve(input), config = readUpdateBootstrap(configPath), uid = process.getuid!();
  if (configPath !== join(resolve(config.directory), 'bootstrap.json')) throw new Error('Migrate from the prepared bootstrap.json');
  const loaded = async (label: string) => {
    try { await promisify(execFile)('launchctl', ['print', `gui/${uid}/${label}`], { timeout: 10_000 }); return true; }
    catch (error) {
      if (/Could not find service/i.test(String((error as { stderr?: string }).stderr))) return false;
      throw error;
    }
  };
  return migrateStandalone({ directory: config.directory, configPath,
    legacyPath: join(homedir(), 'Library/LaunchAgents/my.lucidity.daemon.plist'), daemonDirectory: CONFIG_DIR,
    legacyLoaded: () => loaded('my.lucidity.daemon'), managedLoaded: () => loaded('my.lucidity.updater'),
    managedDefinitionExists: async () => {
      try { await lstat(join(homedir(), 'Library/LaunchAgents/my.lucidity.updater.plist')); return true; }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
    },
    prepare: async () => { await prepareUpdateBootstrap(config); },
    install: () => installUpdateService(configPath),
  });
}
