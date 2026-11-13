import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DaemonUpdateStatusSchema } from '@lucidity/shared';
import { readUpdateBootstrap } from './updates/bootstrapConfig.js';
import { prepareUpdateBootstrap } from './updates/bootstrap.js';
import { migrateUpdateService } from './updates/migrateService.js';
import { installUpdateService } from './updates/installService.js';

export async function runUpdateCli(args: string[]) {
  const [command, input, ...extra] = args;
  if (!input || extra.length || !['prepare', 'setup', 'install', 'migrate', 'run', 'status'].includes(command ?? ''))
    throw new Error('Usage: lucidity updates prepare|setup|install|migrate|run|status /absolute/path/to/bootstrap.json');
  const path = resolve(input), config = readUpdateBootstrap(path);
  if (command === 'status') {
    const status = DaemonUpdateStatusSchema.parse(JSON.parse(readFileSync(join(config.directory, 'status.json'), 'utf8')));
    console.log(JSON.stringify(status, null, 2));
    return;
  }
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  if (manifest.name !== '@opencorelabs/lucidity' || manifest.lucidityUpdate?.protocol !== 1)
    throw new Error('Managed updates require a packaged bootstrap release; source checkouts remain unmanaged');
  if (command === 'setup') {
    const prepared = await prepareUpdateBootstrap(config);
    const { runSetup } = await import('./setup/server.js');
    await runSetup({ background: { install: async () => { await installUpdateService(prepared.configPath); } } });
  } else if (command === 'prepare') {
    const prepared = await prepareUpdateBootstrap(config);
    console.log(`Prepared ${config.release.version}. No service was started.\nConfiguration: ${prepared.configPath}`);
  } else if (command === 'migrate') {
    console.log(`Standalone migration: ${await migrateUpdateService(path)}`);
  } else if (command === 'install') {
    console.log(`Updater service installed: ${await installUpdateService(path)}`);
  } else {
    process.argv = [process.execPath, new URL('./updateService.js', import.meta.url).pathname, path];
    await import('./updateService.js');
  }
}
