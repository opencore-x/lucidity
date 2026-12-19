import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { approval, planPackaging, requireHost, requireMain, requireSpace, withPackagingLock } from './native-package-plan.mjs';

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

test('native runners, disk floor on every volume and one local process even across checkout paths', t => {
  const mini = { platform: 'darwin', arch: 'arm64', hardware: () => 'Mac mini' };
  requireHost('mac-only', mini);
  requireHost('windows-tester', { platform: 'win32', arch: 'x64' });
  for (const wrong of [{ arch: 'x64' }, { platform: 'win32' }, { hardware: () => 'MacBook Pro' }])
    assert.throws(() => requireHost('mac-only', { ...mini, ...wrong }), /Mac mini/);
  assert.throws(() => requireHost('windows-tester', mini), /native Windows/);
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
