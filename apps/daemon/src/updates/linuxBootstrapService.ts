import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { assertLinuxUnitAbsent } from './linuxServiceInspection.js';
import { updateServicePlan, UPDATE_SERVICE_UNIT } from './servicePlan.js';
import type { upgradeBootstrap } from './bootstrapUpgrade.js';

/** systemd can load a definition again even when idle/disabled. Migration uses
 * an explicitly detached copy outside its search path. The operator first stops
 * and disables the unit, moves its exact definition here, then daemon-reloads.
 * This adapter never stops, masks, removes, reloads or registers any unit. */
export function linuxBootstrapService(options: {
  home: string; directory: string; logs: string; daemonDirectory: string;
}, run?: Parameters<typeof assertLinuxUnitAbsent>[1]): Parameters<typeof upgradeBootstrap>[1] {
  const definition = (node: string, supervisorEntry: string, configPath: string) => updateServicePlan({
    ...options, platform: 'linux', uid: 0, node, supervisorEntry, configPath,
  }).contents;
  definition(join(options.directory, 'node'), join(options.directory, 'updateService.js'), join(options.directory, 'bootstrap.json'));
  return {
    daemonDirectory: options.daemonDirectory,
    servicePath: join(options.directory, 'linux-updater.service'), definition,
    async assertUnloaded() {
      for (const unit of [UPDATE_SERVICE_UNIT, 'lucidity-daemon.service']) {
        // Reject even unloaded files and dangling links that can reappear on reload.
        try {
          await lstat(join(options.home, '.config/systemd/user', unit));
          throw Error('Detach the Linux unit definition before bootstrap migration');
        } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
        await assertLinuxUnitAbsent(unit, run);
      }
    },
  };
}
