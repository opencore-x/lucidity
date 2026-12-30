import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { nativePackage } from './native-package.mjs';
import { smokeTimeouts } from './smoke-timeouts.mjs';
import { approval, json, planPackaging, requireMain, requireSpace, withPackagingLock } from './native-package-plan.mjs';

const source = { commit: 'a'.repeat(40), tree: 'b'.repeat(40), parents: ['c'.repeat(40), 'd'.repeat(40)], version: '1.2.3', daemon: '4.5.6' };
const temp = t => {
  const root = mkdtempSync(path.join(tmpdir(), 'native-plan-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
};

test('matches a promoted tree to its exact parents or a manual main retry', () => {
  requireMain(source, source.commit);
  assert.throws(() => requireMain(source, source.parents[1]), /main/);
  const receipt = { approved: true, runId: 11, tree: source.tree, scope: { desktop: true },
    pr: 9, base: source.parents[0], head: source.parents[1] };
  const check = fields => approval(source, () => ({ ...receipt, ...fields }));
  assert.equal(check({}), 11);
  assert.equal(check({ pr: null, base: null, head: source.commit, commit: source.commit }), 11);
  for (const error of [{ tree: source.commit }, { scope: {} }, { approved: false }, { base: source.commit },
    { head: source.commit }, { pr: null, base: null, head: source.commit, commit: source.parents[1] }])
    assert.throws(() => check(error), /approval/);
});

test('all six hosted Desktop receipt checks retain the exact commit and one layer of parents', () => {
  for (const [workflow, count] of [
    ['desktop-managed-input', 1], ['desktop-runtime-inputs', 1], ['desktop-hosted-signing', 3], ['desktop-windows-tester', 1],
  ]) {
    const yaml = readFileSync(new URL(`../../../.github/workflows/${workflow}.yml`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    const checkouts = [...yaml.matchAll(/^ {6}- uses: actions\/checkout@[^\n]+\n((?: {8,}[^\n]+\n)+)/gm)];
    assert.equal(checkouts.length, count, workflow);
    for (const [, settings] of checkouts)
      assert.match(settings, /ref: \$\{\{ github\.sha \}\}\n {10}fetch-depth: 2\n {10}persist-credentials: false/, workflow);
  }
});

test('depth two resolves both parents of a promoted release for PR receipt approval', t => {
  const root = temp(t), remote = path.join(root, 'origin');
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Release Fixture',
    '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args],
  { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(root, 'init', '-q', '-b', 'main', remote);
  git(remote, 'commit', '-qm', 'base', '--allow-empty');
  const base = git(remote, 'rev-parse', 'HEAD');
  git(remote, 'switch', '-qc', 'candidate');
  git(remote, 'commit', '-qm', 'candidate', '--allow-empty');
  const head = git(remote, 'rev-parse', 'HEAD');
  git(remote, 'switch', '-q', 'main');
  git(remote, 'merge', '-q', '--no-ff', '-m', 'promoted', 'candidate');
  const commit = git(remote, 'rev-parse', 'HEAD');
  const tree = git(remote, 'rev-parse', 'HEAD^{tree}');
  const receipt = { pr: 9, runId: 11, approved: true, tree, base, head, scope: { desktop: true } };
  const checkout = depth => {
    const directory = path.join(root, `depth-${depth}`);
    git(root, 'clone', '-q', '--depth', String(depth), pathToFileURL(remote).href, directory);
    return { commit: git(directory, 'rev-parse', 'HEAD'), tree: git(directory, 'rev-parse', 'HEAD^{tree}'),
      parents: git(directory, 'show', '-s', '--format=%P').split(' ') };
  };
  const shallow = checkout(1);
  assert.equal(shallow.commit, commit);
  assert.equal(shallow.tree, tree);
  assert.throws(() => approval(shallow, () => receipt), /approval/);
  const exact = checkout(2);
  assert.deepEqual(exact, { commit, tree, parents: [base, head] });
  assert.equal(approval(exact, () => receipt), 11);
  assert.throws(() => approval(exact, () => ({ ...receipt, base: head, head: base })), /approval/);
});

test('requires a disk floor on every volume and one packaging process across checkout paths', t => {
  const disk = name => ({ bavail: name === 'full' ? 9 : 10, bsize: 1024 ** 3 });
  requireSpace(['source', 'temp'], disk);
  assert.throws(() => requireSpace(['source', 'full'], disk), /10 GiB/);
  const home = temp(t);
  assert.throws(() => withPackagingLock(() => withPackagingLock(assert.fail, home), home), /EEXIST/);
  assert.equal(withPackagingLock(() => 1, home), 1);
});

function payload(root, platform, change = () => {}) {
  const directory = path.join(root, platform);
  mkdirSync(path.join(directory, 'lucidity'), { recursive: true });
  const put = (file, value) => {
    const bytes = JSON.stringify(value);
    writeFileSync(path.join(directory, file), bytes);
    return createHash('sha256').update(bytes).digest('hex');
  };
  const platforms = ['darwin-arm64', 'darwin-x64', 'win32-x64'];
  const release = { version: source.daemon, platforms, runtimeArchives: Object.fromEntries(platforms.map(key => [key, { integrity: 'fixture' }])) };
  const manifest = { schema: 1, platform, apiUrl: 'https://api.lucidity.build', files: {
    'lucidity/package.json': put('lucidity/package.json', { name: '@opencorelabs/lucidity', version: source.daemon, lucidityUpdate: { protocol: 1 } }),
    'lucidity/.lucidity-release.json': put('lucidity/.lucidity-release.json', release),
  }, bootstrap: { release, channel: 'internal', feedUrl: 'https://api.lucidity.my/computer-releases/catalogs/internal.json', keys: { fixture: 'public' } } };
  change(manifest);
  return { directory, platform, manifestSha256: put('manifest.json', manifest) };
}

test('requires both reviewed Mac setups, derives the installer paths and preserves existing outputs', t => {
  const root = temp(t);
  const arm = payload(root, 'darwin-arm64');
  const intel = payload(root, 'darwin-x64');
  const plan = (payloads, main = source.commit) => planPackaging({ target: 'mac-only', main, payloads }, source, root);
  assert.throws(() => plan([arm]), /exact finalized/);
  assert.throws(() => plan([arm, arm]), /Missing/);
  assert.throws(() => plan([arm, intel], source.tree), /Pin/);
  const { builds } = plan([intel, arm]);
  assert.deepEqual(builds.map(b => b.arch), ['arm64', 'x64']);
  assert.equal(path.basename(builds[0].installer), `macos-arm64-1.2.3-${source.tree.slice(0, 20)}-setup-${arm.manifestSha256.slice(0, 20)}-installer`);
  assert.throws(() => plan([arm, payload(root, 'darwin-x64', m => { m.bootstrap.keys = {}; })]), /trust/);
  mkdirSync(builds[0].installer, { recursive: true });
  assert.throws(() => plan([arm, payload(root, 'darwin-x64')]), /existing output/);
});

test('rejects swapped manifests, altered receipts, wrong API or feed and unfinished daemon releases', t => {
  const root = temp(t);
  const bundle = change => payload(root, 'win32-x64', change);
  const plan = item => planPackaging({ target: 'windows-tester', main: source.commit, payloads: [item] }, source, root);
  const valid = bundle();
  assert.match(plan(valid).builds[0].installer, /-installer-windows-tester$/);
  assert.throws(() => plan({ ...valid, manifestSha256: '0'.repeat(64) }), /SHA-256/);
  writeFileSync(path.join(valid.directory, 'lucidity/.lucidity-release.json'), '{}');
  assert.throws(() => plan(valid), /Unverified/);
  for (const change of [m => m.platform = 'darwin-x64', m => m.apiUrl = 'https://localhost',
    m => m.bootstrap.feedUrl = 'https://localhost', m => delete m.bootstrap.release.runtimeArchives,
    m => delete m.bootstrap.release.runtimeArchives['darwin-x64'], m => m.bootstrap.release.version = '0.0.1',
    m => m.bootstrap.release.integrity = 'changed'])
    assert.throws(() => plan(bundle(change)), /Wrong setup|finalized/);
});

// Run the CLI against fake host and subprocess boundaries. All receipts use the real filesystem.
function fixture(t, tester = false) {
  const root = temp(t);
  const file = path.join(root, 'config.json');
  const target = tester ? 'windows-tester' : 'mac-only';
  const platforms = tester ? ['win32-x64'] : ['darwin-arm64', 'darwin-x64'];
  const platform = tester ? 'win32' : 'darwin';
  const payloads = platforms.map(key => payload(root, key));
  writeFileSync(file, JSON.stringify({ main: source.commit, target, payloads }));
  const calls = [];
  const put = (directory, name, data) => {
    mkdirSync(directory);
    writeFileSync(path.join(directory, name), JSON.stringify(data));
  };
  const identity = { commit: source.commit, tree: source.tree, version: source.version };
  const ops = {
    desktop: root, env: tester ? {} : { LUCIDITY_MAC_TEAM_ID: 'ABCDEFGHIJ', APPLE_KEYCHAIN_PROFILE: 'test-only' },
    requireHostedSigningHost: tester ? assert.fail : candidate => assert.deepEqual(candidate, source),
    requireHostedWindowsTester: tester ? candidate => assert.deepEqual(candidate, source) : assert.fail,
    requireSpace() {}, checkout: () => source,
    withPackagingLock: run => withPackagingLock(run, root),
    requireMain: candidate => requireMain(candidate, source.commit), approval: () => 11,
    run(step) {
      calls.push(step);
      const { args, build } = step;
      if (build) put(build.installer, 'artifact.json', {
        ...identity, arch: build.arch, releaseId: build.releaseId, daemonSetupSha256: build.manifestSha256,
        ...(tester ? { channel: target, signing: 'test-only', platform: 'windows' } : { signing: 'distribution', platform: 'macos' }),
      });
      if (args[0] === 'scripts/installer-security-check.mjs') put(args[1], 'receipt.json', { platform, passed: true });
      if (args[0] === 'scripts/smoke.mjs') put(args[2], 'result.json',
        { platform, binary: args[1], signInGate: true, connection: { auth: 'signed-out' } });
      if (args[0] === 'scripts/release-assets.mjs') {
        assert.equal(args[1], '--' + target);
        const downloads = args.slice(3).map(dir => ({ releaseId: json(path.join(dir, 'artifact.json')).releaseId }));
        if (tester) put(args[2], 'tester-1.2.3.json', { ...identity, channel: target, tag: target, prerelease: true, ...downloads[0] });
        else put(args[2], 'downloads.json', { ...identity, tag: 'desktop-v1.2.3', downloads });
      }
    },
  };
  const plan = nativePackage([file], ops);
  return { file, ops, plan, calls, execute: () => nativePackage([file, '--execute'], ops) };
}

test('default is a local read-only plan, with no credentials, lock, remote approval or packaging', t => {
  const { file, ops, plan } = fixture(t);
  assert.equal(plan.dryRun, true);
  assert.equal(existsSync(plan.output), false);
  assert.doesNotMatch(JSON.stringify(plan), /ABCDEFGHIJ|test-only/);
  const offline = { ...ops, env: {}, run: assert.fail, withPackagingLock: assert.fail, requireMain: assert.fail, approval: assert.fail };
  assert.deepEqual(nativePackage([file], offline), plan);
  assert.throws(() => nativePackage([file, '--publish'], offline), /Usage/);
  assert.throws(() => nativePackage([file, '--execute', '--force'], offline), /Usage/);
});

test('Mac distribution signs and checks both architectures in sequence before assembling only those installers', t => {
  const { plan, execute, calls } = fixture(t);
  const result = execute();
  assert.equal(result.runId, 11);
  assert.deepEqual(result, json(path.join(plan.output, 'checked.json')));
  assert.deepEqual(result.releaseIds, plan.builds.map(b => b.releaseId));
  assert.deepEqual(calls.filter(c => c.build).map(c => c.build), plan.builds);
  assert.deepEqual(calls.find(c => c.exe === 'python3')?.args, [
    '../../.github/scripts/with-test-keychain.py', process.execPath, 'scripts/run-encryption-smoke.cjs',
  ]);
  for (const build of plan.builds) {
    const start = calls.findIndex(c => c.build?.arch === build.arch);
    assert.deepEqual(calls[start].args, ['pnpm', 'package:installer', 'darwin', build.arch]);
    assert.deepEqual(calls.slice(start + 1, start + 7).map(c => path.basename(c.exe)),
      ['lipo', 'codesign', 'xcrun', 'spctl', 'hdiutil', 'unzip']);
    assert.match(calls[start + 2].args.join(' '), /ABCDEFGHIJ/);
    assert.equal(calls[start + 7].args[0], 'scripts/smoke.mjs');
    assert.ok(calls[start + 7].args[1].startsWith(build.installer + path.sep));
  }
  assert.deepEqual(calls.at(-1).args, ['scripts/release-assets.mjs', '--mac-only', result.assets, ...plan.builds.map(b => b.installer)]);
});

test('both production targets require their hosted gate before locking or building', t => {
  for (const tester of [false, true]) {
    const { ops, execute, calls, plan } = fixture(t, tester);
    ops[tester ? 'requireHostedWindowsTester' : 'requireHostedSigningHost'] = () => { throw Error('hosted gate rejected'); };
    ops.withPackagingLock = assert.fail;
    assert.throws(execute, /hosted gate rejected/);
    assert.deepEqual(calls, []);
    assert.equal(existsSync(plan.output), false);
  }
});

test('only the Intel Mac release opts into bounded Rosetta timeouts, preserving CI defaults', t => {
  const mini = { platform: 'darwin', arch: 'arm64' };
  const windows = { platform: 'win32', arch: 'x64' };
  const defaults = { launch: 45_000, check: 15_000 };
  const smoke = (tester, host) => fixture(t, tester).plan.commands
    .filter(([, script]) => script === 'scripts/smoke.mjs')
    .map(command => smokeTimeouts(command.slice(4), host));
  assert.deepEqual(smokeTimeouts([], mini), defaults);
  assert.deepEqual(smoke(false, mini), [defaults, { launch: 150_000, check: 120_000 }]);
  assert.deepEqual(smoke(true, windows), [defaults]);
  assert.throws(() => smokeTimeouts(['--rosetta-release'], windows), /Apple Silicon/);
  assert.throws(() => smokeTimeouts(['--rosetta-release', '0'], mini), /Apple Silicon/);
});

test('Windows only builds the x64 tester and hands off the prerelease assets', t => {
  const { plan, execute, calls } = fixture(t, true);
  const result = execute();
  assert.ok(calls.some(c => c.exe === process.execPath && c.args[0] === 'scripts/run-encryption-smoke.cjs'));
  const build = calls.find(c => c.build);
  assert.equal(build.exe, 'cmd.exe');
  assert.equal(build.args.at(-1), 'corepack pnpm package:installer win32 x64 --windows-tester');
  assert.equal(calls.at(-2).args[1], path.join(plan.builds[0].installer, 'win-unpacked', 'Lucidity Build (Tester).exe'));
  assert.deepEqual(calls.at(-1).args, ['scripts/release-assets.mjs', '--windows-tester', result.assets, build.build.installer]);
  assert.deepEqual(result.releaseIds, [build.build.releaseId]);
});

test('missing credentials, test feeds or rejected approval stop execution before any build', t => {
  const { ops, execute, calls, plan } = fixture(t);
  const env = ops.env;
  ops.env = {};
  assert.throws(execute, /notarization/);
  ops.env = { ...env, LUCIDITY_DESKTOP_TEST_FEED: 'fixture' };
  assert.throws(execute, /feed/);
  ops.env = env;
  ops.approval = () => { throw Error('rejected'); };
  assert.throws(execute, /rejected/);
  assert.deepEqual(calls, []);
  assert.equal(existsSync(plan.output), false);
});

test('never marks failed or drifting builds as checked', t => {
  for (const [failure, expected] of [
    ['source', /Source changed/], ['main', /current GitHub main/], ['disk', /disk full/],
    ['payload', /SHA-256/], ['security', /security checks/], ['installer', /installer identity/],
    ['smoke', /smoke evidence/], ['assembly', /Assembled release/], ['command', /command failed/],
  ]) {
    const { ops, plan, calls, execute } = fixture(t, true);
    const run = ops.run;
    ops.run = step => {
      run(step);
      const { args, build } = step;
      if (failure === 'source') ops.checkout = () => ({ ...source, commit: source.tree });
      if (failure === 'main') ops.requireMain = candidate => requireMain(candidate, source.tree);
      if (failure === 'disk') ops.requireSpace = () => { throw Error('disk full'); };
      if (failure === 'payload') writeFileSync(path.join(plan.builds[0].directory, 'manifest.json'), '{}');
      if (failure === 'security' && args[0] === 'scripts/installer-security-check.mjs') writeFileSync(path.join(args[1], 'receipt.json'), '{}');
      if (failure === 'installer' && build) {
        const file = path.join(build.installer, 'artifact.json');
        writeFileSync(file, JSON.stringify({ ...json(file), daemonSetupSha256: build.manifestSha256.slice(0, 20) + '0'.repeat(44) }));
      }
      if (failure === 'command' && build) throw Error('command failed');
      if (failure === 'smoke' && args[0] === 'scripts/smoke.mjs') writeFileSync(path.join(args[2], 'result.json'), '{}');
      if (failure === 'assembly' && args[0] === 'scripts/release-assets.mjs') writeFileSync(path.join(args[2], 'tester-1.2.3.json'), '{}');
    };
    assert.throws(execute, expected, failure);
    assert.equal(existsSync(path.join(plan.output, 'checked.json')), false);
    assert.equal(calls.at(-1).args[0] === 'scripts/release-assets.mjs', failure === 'assembly');
  }
});
