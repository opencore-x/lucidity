import { parseArgs } from 'node:util';
import { homedir } from 'node:os';
import { dirname, join, resolve, delimiter } from 'node:path';
import { realpath, readFile, readdir } from 'node:fs/promises';
import { withInstallationStore } from './installationStore.js';
import { DevelopmentRefresh } from './developmentRefresh.js';
import { developmentService } from './developmentService.js';

export async function runDevelopmentRefresh(args: string[], repository: string, pack: () => Promise<void>) {
  const { values } = parseArgs({ args, options: { inventory: { type: 'boolean' }, cleanup: { type: 'boolean' },
    activate: { type: 'boolean' }, 'prepare-only': { type: 'boolean' }, archive: { type: 'string' },
    protect: { type: 'string', multiple: true }, 'reference-file': { type: 'string', multiple: true },
    'adopt-rollback-receipt': { type: 'string' } } });
  const modes = [values.inventory, values.cleanup, values.activate].filter(Boolean);
  if (modes.length > 1 || modes.length && (values.archive || values['prepare-only'])) throw new Error('Choose one refresh operation');
  const storePath = join(await realpath(join(homedir(), '.lucidity')), 'installations');
  const archive = resolve(values.archive ?? join(repository, 'dist/npm', `opencorelabs-lucidity-${JSON.parse(await readFile(join(repository, 'npm/package.json'), 'utf8')).version}.tgz`));
  const result = await withInstallationStore(storePath, 'development', async store => {
    const refresh = new DevelopmentRefresh(store, developmentService(store, { extraFiles: values['reference-file']?.map(p => resolve(p)) }));
    if (values['adopt-rollback-receipt']) {
      if (values.inventory) throw new Error('Adopting a rollback receipt is a mutation; use it with --cleanup');
      await refresh.adoptRollback(resolve(values['adopt-rollback-receipt']));
    }
    const extra = (values.protect ?? []).map(slot => ({ path: store.slot(slot), reason: 'explicitly protected installation' }));
    if (values.inventory || values.cleanup) {
      const report = await refresh.cleanup(!!values.inventory, extra);
      const count = (await readdir(store.root)).filter(n => !n.startsWith('.')).length;
      if (report.errors.length) process.exitCode = 1;
      return { installations: count, ...report };
    }
    if (extra.length) throw new Error('--protect applies to inventory/cleanup; pending refreshes are protected automatically');
    if (values.activate) return refresh.activate();
    if (!values.archive) await pack();
    const version = JSON.parse(await readFile(join(repository, 'npm/package.json'), 'utf8')).version;
    const candidates = [process.env.npm_execpath, join(dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js'),
      ...(process.env.PATH ?? '').split(delimiter).map(p => join(p, 'npm'))].filter((p): p is string => !!p);
    let npmCli: string | undefined;
    for (const path of candidates) {
      try { const actual = await realpath(path); if (actual.endsWith('/npm-cli.js')) { npmCli = actual; break; } } catch { /* Next installed npm. */ }
    }
    if (!npmCli) throw new Error('An installed Node 22 npm CLI is required');
    const prepared = await refresh.prepare(archive, version, npmCli);
    if (values['prepare-only']) return { phase: 'prepared', ...prepared, state: await refresh.state() };
    return { prepared, ...await refresh.activate() };
  });
  console.log(JSON.stringify(result, null, 2));
}
