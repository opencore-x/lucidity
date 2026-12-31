import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { observeInPlaceUpgrade } from '../scripts/desktop-release/native-acceptance-install.mjs';

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'native-upgrade-fixture-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const destination = join(root, 'installed'), profile = join(root, 'profile'), daemonData = join(root, 'daemon');
  const draft = join(profile, 'draft.json'), history = join(daemonData, 'history.json');
  const binary = join(destination, 'desktop'), resources = join(destination, 'resources');
  const calls = [];
  const options = {
    destination, profile, daemonData,
    async installBaseline(at) {
      assert.equal(at, destination);
      calls.push('baseline install');
      await mkdir(resources, { recursive: true });
      await writeFile(binary, '0.7.0');
      return { binary, resources };
    },
    async installCandidate(at) {
      assert.equal(at, destination);
      assert.equal(await readFile(binary, 'utf8'), '0.7.0');
      calls.push('in-place install');
      await writeFile(binary, '0.8.0');
      return { binary, resources };
    },
    async verifyInstalled(at) {
      assert.equal(at, resources);
      assert.equal(await readFile(binary, 'utf8'), '0.8.0');
      calls.push('installed seal');
      return 'fixture-seal';
    },
    async observeBaseline(installed) {
      assert.deepEqual(installed, { binary, resources, profile, daemonData });
      calls.push('baseline observations');
      await mkdir(profile);
      await mkdir(daemonData);
      await writeFile(draft, 'baseline draft');
      await writeFile(history, 'baseline history');
      return { profile: ['draft.json'], daemonData: ['history.json'] };
    },
    async observeCandidate(installed) {
      assert.deepEqual(installed, { binary, resources, profile, daemonData });
      calls.push('candidate observations');
    },
  };
  return { options, root, draft, history, calls };
}

test('the native upgrade installs in place, checks the new seal, then compares both retained roots', async t => {
  const { options, calls } = await fixture(t);
  assert.equal(await observeInPlaceUpgrade(options), 'fixture-seal');
  assert.deepEqual(calls, ['baseline install', 'baseline observations', 'in-place install',
    'installed seal', 'candidate observations']);
});

test('a missing profile, changed daemon file, bad seal or relocated app fails the upgrade', async t => {
  for (const [label, fail, expected] of [
    ['missing profile', ({ options, draft }) => { options.observeCandidate = () => rm(draft); }, { code: 'ENOENT' }],
    ['changed daemon state', ({ options, history }) => {
      options.observeCandidate = () => writeFile(history, 'changed history!');
    }, /Daemon data changed/],
    ['bad seal', ({ options }) => { options.verifyInstalled = () => assert.fail('bad daemon seal'); }, /bad daemon seal/],
    ['moved installation', ({ options }) => { options.installCandidate = () => ({ binary: 'elsewhere' }); }, /moved the installation/],
  ]) {
    await t.test(label, async t => {
      const input = await fixture(t);
      fail(input);
      await assert.rejects(observeInPlaceUpgrade(input.options), expected);
      if (label === 'bad seal') assert(!input.calls.includes('candidate observations'));
    });
  }
});

test('retention requires both roots and rejects traversal or symlinks before the upgrade', async t => {
  for (const [label, name, expected] of [
    ['empty observations', undefined, /Select retained files in both data roots/],
    ['traversal', '../outside', /relative retained file path/],
    ['symlink', 'link', /inside its data root/],
  ]) {
    await t.test(label, async t => {
      const { options, root, calls } = await fixture(t);
      const prepare = options.observeBaseline;
      options.observeBaseline = async app => {
        const result = await prepare(app);
        if (label === 'symlink') {
          const outside = join(root, 'outside');
          await writeFile(outside, 'out of scope');
          await symlink(outside, join(app.profile, name));
        }
        return { ...result, profile: name ? [name] : [] };
      };
      await assert.rejects(observeInPlaceUpgrade(options), expected);
      assert(!calls.includes('in-place install'));
    });
  }
});
