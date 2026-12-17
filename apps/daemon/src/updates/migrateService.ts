import { lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { CONFIG_DIR } from '../config.js';
import { readUpdateBootstrap } from './bootstrapConfig.js';
import { prepareUpdateBootstrap } from './bootstrap.js';
import { installUpdateService } from './installService.js';
import { migrateStandalone } from './migration.js';
import { macJobLoaded } from './macBootstrapService.js';
import { desktopMacStandalone, STANDALONE_LABEL } from './desktopMacService.js';

export async function migrateUpdateService(input: string, options: { desktop?: boolean } = {}) {
  if (process.platform !== 'darwin') throw new Error('Standalone service migration currently supports macOS. Other platforms need their existing service stopped and reviewed before managed installation.');
  const configPath = resolve(input), config = readUpdateBootstrap(configPath), uid = process.getuid!();
  if (configPath !== join(resolve(config.directory), 'bootstrap.json')) throw new Error('Migrate from the prepared bootstrap.json');
  const legacyPath = join(homedir(), 'Library/LaunchAgents', `${STANDALONE_LABEL}.plist`);
  return migrateStandalone({ directory: config.directory, configPath, legacyPath, daemonDirectory: CONFIG_DIR,
    legacyLoaded: () => macJobLoaded(uid, STANDALONE_LABEL), managedLoaded: () => macJobLoaded(uid, 'my.lucidity.updater'),
    managedDefinitionExists: async () => {
      try { await lstat(join(homedir(), 'Library/LaunchAgents/my.lucidity.updater.plist')); return true; }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
    },
    prepare: async () => { await prepareUpdateBootstrap(config); },
    install: () => installUpdateService(configPath, options),
    ...(options.desktop ? {
      ...desktopMacStandalone({ path: legacyPath, directory: CONFIG_DIR, uid }),
      verifyManaged: () => installUpdateService(configPath, options),
    } : {}),
  });
}
