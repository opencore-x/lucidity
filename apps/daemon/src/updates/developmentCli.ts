import { parseArgs } from 'node:util';
import { homedir } from 'node:os';
import { dirname, join, resolve, delimiter } from 'node:path';
import { realpath, readFile, readdir } from 'node:fs/promises';
import { withInstallationStore, type InstallationStore } from './installationStore.js';
import { DevelopmentRefresh, NothingPrepared, type DevelopmentService } from './developmentRefresh.js';
import { developmentService } from './developmentService.js';

/** A refresh that stopped, with the step it stopped in so the first line says where. */
export class RefreshFailure extends Error {
  constructor(readonly step: string, message: string, options?: ErrorOptions) { super(message, options); this.name = 'RefreshFailure'; }
}

/** Replaceable pieces, so the sequence can run against a throwaway data directory and a fake service. */
export type RefreshDeps = {
  home?: string;
  env?: NodeJS.ProcessEnv;
  npmCli?: string;
  service?: (store: InstallationStore, extraFiles?: string[]) => DevelopmentService;
  log?: (text: string) => void;
  warn?: (text: string) => void;
};

const agentShellWarning = 'This shell was started by the daemon. Activating restarts the daemon and ends this session. ' +
  'If the command is cut off, run pnpm daemon:reload again from a new session and it will finish the activation.';

export async function runDevelopmentRefresh(args: string[], repository: string, pack: () => Promise<void>, deps: RefreshDeps = {}) {
  const { values } = parseArgs({ args, options: { inventory: { type: 'boolean' }, cleanup: { type: 'boolean' },
    activate: { type: 'boolean' }, 'prepare-only': { type: 'boolean' }, archive: { type: 'string' },
    protect: { type: 'string', multiple: true }, 'reference-file': { type: 'string', multiple: true },
    'adopt-rollback-receipt': { type: 'string' } } });
  const log = deps.log ?? ((text: string) => console.log(text)), warn = deps.warn ?? ((text: string) => console.error(text));
  const env = deps.env ?? process.env;
  const modes = [values.inventory, values.cleanup, values.activate].filter(Boolean);
  if (modes.length > 1 || modes.length && (values.archive || values['prepare-only'])) throw new Error('Choose one refresh operation');
  const storePath = join(await realpath(join(deps.home ?? homedir(), '.lucidity')), 'installations');
  const archive = resolve(values.archive ?? join(repository, 'dist/npm', `opencorelabs-lucidity-${JSON.parse(await readFile(join(repository, 'npm/package.json'), 'utf8')).version}.tgz`));
  const result = await withInstallationStore(storePath, 'development', async store => {
    const service = (deps.service ?? ((s, extraFiles) => developmentService(s, { extraFiles })))(store, values['reference-file']?.map(p => resolve(p)));
    const refresh = new DevelopmentRefresh(store, service);
    // Set once the refresh itself starts, so a refused option is not remembered as a failed refresh.
    let step: string | undefined, label = 'options';
    const begin = (name: string) => { step = label = name; };
    const problems = (found: string[] | undefined, what: string) => { if (found?.length) warn(`${what}, but cleanup reported: ${found.join('; ')}`); };
    const active = async () => {
      const live = await service.inspect();
      if (!live.healthy) throw new Error(`The daemon did not pass its health check after activation (installation ${live.slot}, ${live.loaded ? 'loaded' : 'not loaded'})`);
      return `daemon ${live.slot} active, pid ${live.pid}`;
    };
    const activate = async () => {
      const { pending } = await refresh.state();
      if (env.LUCIDITY_PORT && pending && (await service.inspect()).slot !== pending.candidate) warn(agentShellWarning);
      const finished = await refresh.activate();
      problems(finished.cleanup?.errors, 'Activation succeeded');
      return finished;
    };
    try {
      if (values['adopt-rollback-receipt']) {
        if (values.inventory) throw new Error('Adopting a rollback receipt is a mutation; use it with --cleanup');
        await refresh.adoptRollback(resolve(values['adopt-rollback-receipt']));
      }
      const extra = (values.protect ?? []).map(slot => ({ path: store.slot(slot), reason: 'explicitly protected installation' }));
      if (values.inventory || values.cleanup) {
        const report = await refresh.cleanup(!!values.inventory, extra);
        const count = (await readdir(store.root)).filter(n => !n.startsWith('.')).length;
        if (report.errors.length) process.exitCode = 1;
        label = 'cleanup';
        return { installations: count, ...report };
      }
      if (extra.length) throw new Error('--protect applies to inventory/cleanup; pending refreshes are protected automatically');
      if (values.activate) { begin('activate'); return { ...await activate(), summary: await active() }; }
      const unfinished = await refresh.interrupted();
      if (unfinished) {
        if (values['prepare-only'])
          throw new Error(`An earlier activation of ${unfinished.slot} did not finish (${unfinished.phase}). Run pnpm daemon:reload --activate to finish it first.`);
        warn(`An earlier activation of ${unfinished.slot} did not finish (${unfinished.phase}). Finishing it first.`);
        begin('recover');
        const finished = await activate();
        return { recovered: unfinished, ...finished, summary: await active(),
          note: 'Run pnpm daemon:reload again to refresh with the current checkout.' };
      }
      begin('pack');
      if (!values.archive) await pack();
      begin('prepare');
      const version = JSON.parse(await readFile(join(repository, 'npm/package.json'), 'utf8')).version;
      const candidates = [deps.npmCli, env.npm_execpath, join(dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js'),
        ...(env.PATH ?? '').split(delimiter).map(p => join(p, 'npm'))].filter((p): p is string => !!p);
      let npmCli: string | undefined;
      for (const path of candidates) {
        try { const actual = await realpath(path); if (actual.endsWith('/npm-cli.js')) { npmCli = actual; break; } } catch { /* Next installed npm. */ }
      }
      if (!npmCli) throw new Error('An installed Node 22 npm CLI is required');
      const prepared = await refresh.prepare(archive, version, npmCli);
      problems(prepared.cleanup.errors, `Prepared ${prepared.runtime.name}`);
      if (values['prepare-only']) {
        const live = await service.inspect();
        return { phase: 'prepared', ...prepared, state: await refresh.state(),
          summary: `prepared ${prepared.runtime.name}; daemon still on ${live.slot}` };
      }
      begin('activate');
      return { prepared, ...await activate(), summary: await active() };
    } catch (error) {
      if (step && !(error instanceof NothingPrepared)) await refresh.recordFailure(step, error).catch(() => undefined);
      throw error instanceof RefreshFailure ? error
        : new RefreshFailure(label, error instanceof Error ? error.message : String(error), { cause: error });
    }
  });
  const { summary, ...report } = result as typeof result & { summary?: string };
  log(JSON.stringify(report, null, 2));
  if (summary) log(summary);
  return result;
}
