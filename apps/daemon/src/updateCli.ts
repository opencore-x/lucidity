import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DaemonUpdateStatusSchema } from '@lucidity/shared';
import { readUpdateBootstrap, readUpdateBootstrapInput, UpdateBootstrapSchema } from './updates/bootstrapConfig.js';
import { prepareUpdateBootstrap } from './updates/bootstrap.js';
import { migrateUpdateService } from './updates/migrateService.js';
import { installUpdateService } from './updates/installService.js';
import { migrateBootstrapService } from './updates/bootstrapUpgradeService.js';

export async function runUpdateCli(args: string[]) {
  const [command, input, ...rest] = args;
  // Lucidity Build drives setup itself and asks for the session on stdout.
  const app = command === 'setup' && rest.length === 1 && rest[0] === '--app';
  const extra = app ? [] : rest;
  if (!input || extra.length || !['prepare', 'setup', 'install', 'migrate', 'run', 'status', 'upgrade-bootstrap', 'rollback-bootstrap'].includes(command ?? ''))
    throw new Error('Usage: lucidity updates prepare|setup|install|migrate|run|status CONFIG | setup CONFIG --app | upgrade-bootstrap REQUEST | rollback-bootstrap RECEIPT');
  const path = resolve(input);
  if (command === 'status') {
    const config = readUpdateBootstrap(path);
    const status = DaemonUpdateStatusSchema.parse(JSON.parse(readFileSync(join(config.directory, 'status.json'), 'utf8')));
    console.log(JSON.stringify(status, null, 2));
    return;
  }
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  if (manifest.name !== '@opencorelabs/lucidity' || manifest.lucidityUpdate?.protocol !== 1)
    throw new Error('Managed updates require a packaged bootstrap release; source checkouts remain unmanaged');
  if (command === 'upgrade-bootstrap' || command === 'rollback-bootstrap') {
    console.log(JSON.stringify(await migrateBootstrapService(path, command === 'rollback-bootstrap'), null, 2));
    console.log('Service definition saved. No service was started; native readiness is not yet verified.');
    return;
  }
  const bootstrapInput = readUpdateBootstrapInput(path);
  const config = UpdateBootstrapSchema.parse(bootstrapInput);
  if (command === 'setup') {
    const { runSetup } = await import('./setup/server.js');
    if (app) {
      const { prepareDesktopUpdateService } = await import('./updates/desktopSetupService.js');
      const install = await prepareDesktopUpdateService(config);
      await runSetup({ app, background: { install } });
    } else {
      const prepared = await prepareUpdateBootstrap(bootstrapInput);
      await runSetup({ background: { install: async () => { await installUpdateService(prepared.configPath); } } });
    }
  } else if (command === 'prepare') {
    const prepared = await prepareUpdateBootstrap(bootstrapInput);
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
