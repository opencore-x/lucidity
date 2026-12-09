import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises';
import { join, delimiter } from 'node:path';
import { existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { create } from 'tar';
import { withInstallationStore, writeMetadata } from './installationStore.js';
import { DevelopmentRefresh, type DevelopmentService } from './developmentRefresh.js';
import { RefreshFailure, runDevelopmentRefresh } from './developmentCli.js';

const npmCli = [process.env.TEST_NPM_CLI, ...(process.env.PATH ?? '').split(delimiter).map(p => join(p, 'npm'))]
  .filter((p): p is string => !!p && existsSync(p)).map(p => realpathSync(p)).find(p => p.endsWith('npm-cli.js'))!;
if (!npmCli) throw new Error('Set TEST_NPM_CLI to an installed npm CLI');

async function packageFiles(path: string, content: string) {
  await mkdir(join(path, 'dist'), { recursive: true }); await mkdir(join(path, 'bin'), { recursive: true });
  await writeFile(join(path, 'package.json'), JSON.stringify({ name: '@opencorelabs/lucidity', version: '0.9.6', type: 'module' }));
  await writeFile(join(path, 'npm-shrinkwrap.json'), JSON.stringify({ name: '@opencorelabs/lucidity', version: '0.9.6', lockfileVersion: 3,
    packages: { '': { name: '@opencorelabs/lucidity', version: '0.9.6' } } }));
  await writeFile(join(path, 'dist/index.js'), content); await writeFile(join(path, 'bin/lucidity.js'), content);
}

/** A throwaway home with one installation, a fake service for the daemon and a fake checkout. Nothing
 * here reads the real daemon, its service definition or its data. */
async function fixture(run: (f: Awaited<ReturnType<typeof setUp>>) => Promise<void>) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'lucidity-reload-cli-')));
  try { await run(await setUp(directory)); } finally { await rm(directory, { recursive: true, force: true }); }
}
async function setUp(directory: string) {
  const home = join(directory, 'home'), repository = join(directory, 'repository');
  await mkdir(join(home, '.lucidity'), { recursive: true }); await mkdir(join(repository, 'npm'), { recursive: true });
  await writeFile(join(repository, 'npm/package.json'), JSON.stringify({ version: '0.9.6' }));
  const storePath = join(await realpath(join(home, '.lucidity')), 'installations');
  await withInstallationStore(storePath, 'development', async store => { await packageFiles(join(store.slot('0.9.6-dev-old'), store.packageRelative()), 'old'); });
  const live = { slot: '0.9.6-dev-old', healthy: true, loaded: true, pid: 4242 }, events: string[] = [];
  const service: DevelopmentService = { inspect: async () => ({ ...live }), references: async () => [],
    quiesce: async () => { events.push('drained'); },
    activate: async slot => { events.push(`activate:${slot}`); live.slot = slot; live.healthy = true; },
    verify: async slot => { events.push(`ready:${slot}`); assert.equal(live.slot, slot); },
    resume: async () => { events.push('resumed'); } };
  const logs: string[] = [], warnings: string[] = [];
  let packs = 0, packFailure: Error | undefined;
  const cli = (args: string[], env: NodeJS.ProcessEnv = { PATH: process.env.PATH }) => runDevelopmentRefresh(args, repository,
    async () => { packs++; if (packFailure) throw packFailure; }, { home, env, npmCli, service: () => service,
      log: text => logs.push(text), warn: text => warnings.push(text) });
  const withStore = <T>(action: (refresh: DevelopmentRefresh) => Promise<T>) => withInstallationStore(storePath, 'development',
    store => action(new DevelopmentRefresh(store, service, 0)));
  const archive = async (text: string) => {
    await packageFiles(join(directory, 'package'), text);
    const path = join(directory, `${text.replace(/\W+/g, '-')}.tgz`);
    await create({ file: path, cwd: directory, portable: true, gzip: true }, ['package']); return path;
  };
  return { live, events, service, logs, warnings, cli, withStore, archive, storePath, packs: () => packs,
    failPack: (error?: Error) => { packFailure = error; } };
}
type Fixture = Awaited<ReturnType<typeof setUp>>;

/** Leave an activation of the prepared candidate stopped in `phase`, with the daemon on `slot`. */
async function interrupt(f: Fixture, phase: 'activating' | 'verifying' | 'recovery_required', onCandidate: boolean) {
  await f.cli(['--prepare-only', '--archive', await f.archive(`candidate ${phase}`)]);
  const candidate = await f.withStore(async refresh => {
    const state = await refresh.state(); state.pending!.phase = phase;
    await writeMetadata(refresh.statePath, state); return state.pending!.candidate;
  });
  if (onCandidate) f.live.slot = candidate;
  f.events.length = 0; f.logs.length = 0; f.warnings.length = 0;
  return candidate;
}

test('a refresh ends by naming the installation that is active and its process', () => fixture(async f => {
  const result = await f.cli(['--archive', await f.archive('first')]);
  assert.match(f.logs.at(-1)!, /^daemon 0\.9\.6-dev-[0-9a-f]+ active, pid 4242$/);
  assert.equal(f.logs.at(-1), `daemon ${f.live.slot} active, pid 4242`);
  assert.deepEqual(f.warnings, []);
  assert.equal(f.packs(), 0, 'an archive that was given is not packed again');
  assert.ok('prepared' in result);
}));

test('without an archive the checkout is packed first, and a missing archive fails in the prepare step', () => fixture(async f => {
  await assert.rejects(f.cli([]), (error: unknown) => error instanceof RefreshFailure && error.step === 'prepare');
  assert.equal(f.packs(), 1);
}));

test('a failed pack names its step, is remembered, and a later activate says why instead of "no prepared refresh"', () => fixture(async f => {
  f.failPack(new Error('Source changed during packaging (apps/daemon/src/a.ts was edited); rebuild before distributing'));
  await assert.rejects(f.cli([]), (error: unknown) => error instanceof RefreshFailure && error.step === 'pack' && /a\.ts was edited/.test(error.message));
  for (let attempt = 0; attempt < 2; attempt++) {
    await assert.rejects(f.cli(['--activate']), (error: unknown) => {
      const message = (error as Error).message;
      assert.match(message, /^No prepared development refresh\. The last refresh stopped during pack at \d{4}-.*a\.ts was edited/);
      assert.doesNotMatch(message, /No prepared.*No prepared/s, 'asking again must not bury the real cause');
      return true;
    });
  }
  f.failPack(undefined);
  await f.cli(['--archive', await f.archive('works now')]);
  await assert.rejects(f.cli(['--activate']), (error: unknown) => !/last refresh stopped/.test((error as Error).message) && /^No prepared development refresh$/.test((error as Error).message));
}));

test('an option that is refused is not remembered as a failed refresh', () => fixture(async f => {
  f.failPack(new Error('pack broke'));
  await assert.rejects(f.cli([]), /pack broke/);
  f.failPack(undefined);
  await f.cli(['--archive', await f.archive('fine')]);
  await assert.rejects(f.cli(['--protect', '0.9.6-dev-old']), /--protect applies to inventory\/cleanup/);
  await assert.rejects(f.cli(['--activate']), /No prepared development refresh$/);
}));

test('--prepare-only will not pile a candidate on an unfinished activation, and names the command to run', () => fixture(async f => {
  await interrupt(f, 'verifying', true);
  await assert.rejects(f.cli(['--prepare-only', '--archive', await f.archive('another')]),
    (error: unknown) => /did not finish \(verifying\)\. Run pnpm daemon:reload --activate to finish it first/.test((error as Error).message));
}));

for (const [phase, onCandidate] of [['verifying', true], ['recovery_required', true], ['activating', true], ['activating', false]] as const) {
  test(`the next plain run finishes an activation left in ${phase}${onCandidate ? '' : ' before the restart happened'}`, () => fixture(async f => {
    const candidate = await interrupt(f, phase, onCandidate);
    const result = await f.cli([]);
    assert.equal(f.packs(), 0, 'finishing the earlier activation needs no new build');
    assert.match(f.warnings.join('\n'), new RegExp(`earlier activation of ${candidate} did not finish \\(${phase}\\). Finishing it first`));
    assert.equal(f.logs.at(-1), `daemon ${candidate} active, pid 4242`);
    assert.equal(f.live.slot, candidate);
    const state = await f.withStore(refresh => refresh.state());
    assert.equal(state.pending, undefined); assert.equal(state.resume, undefined); assert.equal(state.active, candidate);
    assert.equal(f.events.includes('resumed'), true);
    assert.equal(f.events.includes(`activate:${candidate}`), !onCandidate, 'a candidate already running is verified, not activated again');
    assert.ok('recovered' in result && result.recovered.phase === phase);
    assert.match(f.logs.join('\n'), /Run pnpm daemon:reload again to refresh with the current checkout/);
    // With nothing left unfinished, a plain run goes back to preparing.
    await assert.rejects(f.cli([]), (error: unknown) => error instanceof RefreshFailure && error.step === 'prepare');
  }));
}

test('a lost resume receipt is finished by the next plain run too', () => fixture(async f => {
  await f.cli(['--prepare-only', '--archive', await f.archive('candidate resume')]);
  const lose = f.service.resume;
  let lost = true;
  f.service.resume = async nonce => { if (lost) { lost = false; throw new Error('lost resume reply'); } return lose(nonce); };
  await assert.rejects(f.cli(['--activate']), /lost resume reply/);
  assert.equal((await f.withStore(refresh => refresh.interrupted()))?.phase, 'resume');
  f.logs.length = 0; f.warnings.length = 0;
  await f.cli([]);
  assert.match(f.warnings.join('\n'), /did not finish \(resume\)/);
  assert.equal((await f.withStore(refresh => refresh.state())).resume, undefined);
  assert.match(f.logs.at(-1)!, /^daemon .* active, pid 4242$/);
}));

test('a daemon that is not answering after activation is an error, not a quiet success', () => fixture(async f => {
  await f.cli(['--prepare-only', '--archive', await f.archive('candidate unhealthy')]);
  const resume = f.service.resume;
  f.service.resume = async nonce => { await resume(nonce); f.live.healthy = false; };
  await assert.rejects(f.cli(['--activate']), (error: unknown) => error instanceof RefreshFailure && error.step === 'activate'
    && /did not pass its health check after activation \(installation 0\.9\.6-dev-[0-9a-f]+, loaded\)/.test(error.message));
  assert.match(f.warnings.join('\n'), /Activation succeeded, but cleanup reported/);
}));

test('cleanup problems after a good refresh are printed as warnings', () => fixture(async f => {
  await f.cli(['--archive', await f.archive('first refresh')]);
  // Another installation gets selected and the recorded rollback is removed by hand.
  await f.withStore(async refresh => {
    await packageFiles(join(refresh.store.slot('0.9.6-dev-manual'), refresh.store.packageRelative()), 'manual');
    await rm(refresh.store.slot('0.9.6-dev-old'), { recursive: true });
  });
  f.live.slot = '0.9.6-dev-manual'; f.warnings.length = 0;
  await f.cli(['--prepare-only', '--archive', await f.archive('second refresh')]);
  assert.match(f.warnings.join('\n'), /Prepared 0\.9\.6-dev-[0-9a-f]+, but cleanup reported: .*0\.9\.6-dev-old is missing/);
}));

test('a shell started by the daemon is told that activating ends its session; others are not', () => fixture(async f => {
  await f.cli(['--archive', await f.archive('from outside')]);
  assert.deepEqual(f.warnings, []);
  await f.cli(['--archive', await f.archive('from inside'), '--prepare-only']);
  assert.deepEqual(f.warnings, [], 'preparing never restarts the daemon, so it never warns');
  await f.cli(['--activate'], { PATH: process.env.PATH, LUCIDITY_PORT: '4100' });
  assert.match(f.warnings.join('\n'), /Activating restarts the daemon and ends this session.*run pnpm daemon:reload again from a new session/);
}));
