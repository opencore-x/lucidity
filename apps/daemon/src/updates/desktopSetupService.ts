import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadConfig } from '../config.js';
import { assertBootstrapRuntime, prepareUpdateBootstrap } from './bootstrap.js';
import { readUpdateBootstrap, type UpdateBootstrap } from './bootstrapConfig.js';
import { installUpdateService } from './installService.js';
import { migrateUpdateService } from './migrateService.js';
import { macJobLoaded } from './macBootstrapService.js';
import { fileExists } from './desktopServiceRegistration.js';
import { STANDALONE_LABEL } from './desktopMacService.js';
import { preparedDaemonRuntime } from './installer.js';
import { withInstallationStore, owned } from './installationStore.js';
import { retainedSupervisorNode } from './bundledRuntime.js';

/** Desktop setup can resume the installed bootstrap after its bundled seed
 * changes. Repair uses the installed paths and leaves the update journal intact. */
export async function prepareDesktopUpdateService(seed: UpdateBootstrap, operations = {
  async prepare(config: UpdateBootstrap) {
    await retainedSupervisorNode(config);
    await prepareUpdateBootstrap(config);
  },
  async verify(config: UpdateBootstrap) {
    assertBootstrapRuntime(config);
    await retainedSupervisorNode(config);
    const root = join(config.directory, 'runtimes');
    await withInstallationStore(root, 'managed', async store => {
      const runtime = await preparedDaemonRuntime(root, config.release);
      await store.inspect(config.release.version);
      await owned(join(runtime.cwd, 'dist/updateService.js'), false);
    });
  },
  start: startDesktopUpdateService,
}) {
  const path = join(resolve(seed.directory), 'bootstrap.json');
  if (!await fileExists(path)) await operations.prepare(seed);
  else {
    const installed = readUpdateBootstrap(path);
    if (resolve(installed.directory) !== resolve(seed.directory))
      throw new Error('Existing bootstrap points to a different installation.');
    await operations.verify(installed);
  }
  return () => operations.start(path);
}

async function startDesktopUpdateService(path: string) {
  loadConfig();
  if (process.platform === 'darwin' &&
      (await fileExists(join(homedir(), 'Library/LaunchAgents', `${STANDALONE_LABEL}.plist`)) ||
       await macJobLoaded(process.getuid!(), STANDALONE_LABEL) ||
       await fileExists(join(readUpdateBootstrap(path).directory, 'migration.json')))) {
    await migrateUpdateService(path, { desktop: true });
    return;
  }
  await installUpdateService(path, { desktop: true });
}
