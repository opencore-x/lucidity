import assert from 'node:assert/strict';
import test from 'node:test';
import { feed, repo, tester } from './candidate.mjs';
import { assertReleaseTarget, parseArgs, publish, verifyHandoff, verifyReleaseVersion, verifyWebsite } from './publish.mjs';

function fixture(windows = false) {
  const file = name => ({ name, size: 100, digest: 'sha256:' + name, state: 'uploaded' });
  const plan = { tag: windows ? tester : 'desktop-v1.0.1', version: '1.0.1',
    files: (windows ? [feed, 'setup.exe', 'sums'] : ['arm.dmg', 'intel.dmg', 'sums']).map(file) };
  const previous = { ...file(feed), digest: 'sha256:previous' };
  const release = { tagName: plan.tag, isDraft: !windows, isPrerelease: windows,
    assets: windows ? [previous, file('older.exe')] : [] };
  const history = [];
  const ops = {
    exists: () => true,
    view: () => structuredClone(release),
    latest: () => plan.tag,
    verifyTarget: () => {},
    send: async (tag, f, replace) => {
      history.push(f.name);
      assert.equal(tag, plan.tag);
      assert.equal(replace, release.assets.some(a => a.name === f.name));
      release.assets = release.assets.filter(a => a.name !== f.name).concat(f);
      return true;
    },
    guard: async () => history.push('guard'),
    finish: () => { history.push('finish'); release.isDraft = false; },
    wait: async () => history.push('wait'),
    backup: async () => previous,
  };
  return { plan, release, ops, history, previous };
}

test('dry run unless explicitly publishing one complete channel', () => {
  const mac = ['mac-only', 'dir', 'notes.md', 'keys', 'arm', 'intel'];
  assert.equal(parseArgs(mac).apply, false);
  assert.equal(parseArgs([...mac, '--publish']).apply, true);
  assert.equal(parseArgs([tester, ...mac.slice(1, -1), '--publish']).windows, true);
  assert.throws(() => parseArgs([...mac, '--publish', '--publish']));
  assert.throws(() => parseArgs([tester, ...mac.slice(1)]));
  assert.throws(() => parseArgs([...mac, '--force']));
});

test('a timeout retries only the unfinished Mac asset and resumes without a second publication', async () => {
  const { ops, plan, history, release } = fixture();
  ops.exists = () => false;
  ops.create = () => history.push('draft');
  const send = ops.send;
  ops.send = async (...args) => {
    if (history.length === 1) {
      history.push('timeout');
      release.assets.push({ name: args[1].name, state: 'starter', size: 0 });
    } else return send(...args);
  };
  await publish(plan, ops);
  assert.deepEqual(history, ['draft', 'timeout', 'wait', 'arm.dmg', 'intel.dmg', 'sums', 'guard', 'finish']);
  ops.exists = () => true;
  await publish(plan, ops);
  assert.equal(history.length, 8);
});

test('unexpected, partial and changed public assets cannot become Latest', async () => {
  for (const bad of [{ name: 'extra' }, { name: 'arm.dmg', size: 5 }, { name: 'arm.dmg', digest: 'wrong' }]) {
    const { ops, release, plan, history } = fixture();
    release.assets.push(bad);
    await assert.rejects(publish(plan, ops), /Unknown|Immutable/);
    assert.deepEqual(history, []);
  }
  const { ops, plan, history } = fixture();
  ops.send = async () => {};
  await assert.rejects(publish(plan, ops), /Upload failed/);
  assert.deepEqual(history, ['wait', 'wait', 'wait']);
});

test('the first Windows tester follows an approved draft and uploads its feed last', async () => {
  const { ops, plan, history, release } = fixture(true);
  ops.exists = () => false;
  ops.create = () => {
    history.push('draft');
    release.isDraft = true;
    release.assets = [];
  };
  ops.backup = () => assert.fail('The first draft has no previous feed');
  await publish(plan, ops);
  assert.deepEqual(history, ['draft', 'setup.exe', 'sums', 'guard', feed, 'finish']);
  assert(release.isPrerelease && !release.isDraft);
});

test('Desktop version approval ignores unrelated Latest tags and respects the legacy floor', () => {
  const tag = tagName => ({ tagName, isDraft: false, isPrerelease: false });
  const plan = version => ({ tag: 'desktop-v' + version, version });
  verifyReleaseVersion(plan('0.7.1'), [tag('npm-v9.9.9'), { ...tag('desktop-v9.9.9'), isDraft: true }]);
  assert.throws(() => verifyReleaseVersion(plan('0.7.0'), []), /legacy/);
  assert.throws(() => verifyReleaseVersion({ tag: tester, version: '0.7.0' }, []), /legacy/);
  assert.throws(() => verifyReleaseVersion(plan('0.9.0'), [tag('desktop-v0.10.0')]), /downgrade/);
  verifyReleaseVersion(plan('0.10.0'), [tag('desktop-v0.10.0')]);
});

test('a new tag must point to the approved commit, including on a retry', () => {
  const draft = { tagName: 'desktop-v0.7.1', isDraft: true, targetCommitish: 'approved' };
  const ref = 'refs/tags/' + draft.tagName;
  assertReleaseTarget('approved', draft, '');
  assert.throws(() => assertReleaseTarget('approved', { ...draft, targetCommitish: 'dev' }, ''), /wrong commit/);
  assert.throws(() => assertReleaseTarget('approved', draft, 'dev\t' + ref), /approved commit/);
  assertReleaseTarget('approved', { ...draft, isDraft: false }, 'tag-object\t' + ref + '\napproved\t' + ref + '^{}');
  assert.throws(() => assertReleaseTarget('approved', { ...draft, isDraft: false }, ''), /approved commit/);
});

test('Windows switches the feed last and keeps older downloads and prerelease status', async () => {
  const { ops, plan, history, release } = fixture(true);
  await publish(plan, ops);
  assert.deepEqual(history, ['setup.exe', 'sums', 'guard', feed, 'finish']);
  assert(release.assets.some(a => a.name === 'older.exe'));
  assert(release.isPrerelease);
  await publish(plan, ops);
  assert.deepEqual(history.slice(5), ['guard', 'finish']);
});

test('a changed approval or concurrent feed update blocks the switch', async () => {
  for (const concurrent of [false, true]) {
    const { ops, plan, history, release } = fixture(true);
    ops.guard = () => {
      if (!concurrent) throw Error('approval changed');
      release.assets[0] = { ...release.assets[0], digest: 'other' };
    };
    await assert.rejects(publish(plan, ops), /changed/);
    assert.deepEqual(history, ['setup.exe', 'sums']);
  }
});

test('recover the previous Windows feed after failed replacement, then report the failure', async () => {
  const { ops, plan, release, previous, history } = fixture(true);
  const send = ops.send;
  ops.send = async (tag, f, replace) => {
    if (f.name === feed && f.digest !== previous.digest) {
      release.assets = release.assets.filter(a => a.name !== feed);
      return;
    }
    await send(tag, f, replace);
  };
  await assert.rejects(publish(plan, ops), /Upload failed/);
  assert.deepEqual(release.assets.find(a => a.name === feed), previous);
  assert(!history.includes('finish'));
});

test('website check waits for caches and checks both Mac links', async () => {
  const { plan } = fixture();
  let count = 0;
  const page = async () => new Response(['arm.dmg', 'intel.dmg'].slice(0, ++count)
    .map(n => `https://github.com/${repo}/releases/download/${plan.tag}/${n}`).join(' '));
  await verifyWebsite(plan, page, async () => {});
  assert.equal(count, 2);
  await assert.rejects(verifyWebsite(fixture(true).plan, page, async () => {}), /still need verification/);
});

test('native packaging completion must cover this approval, source, channel and installer set', () => {
  const source = { commit: 'main', tree: 'tree', parents: ['base', 'head'], version: '1.2.3', daemon: '0.17.0' };
  const plan = { tag: 'desktop-v1.2.3', clients: [{ releaseId: 'intel' }, { releaseId: 'arm' }] };
  const record = { target: 'mac-only', source, runId: 123, releaseIds: ['arm', 'intel'] };
  verifyHandoff(record, plan, source, 123);
  for (const changes of [{ target: tester }, { runId: 124 }, { releaseIds: ['arm', 'arm'] },
    { source: { ...source, daemon: '0.16.0' } }, { source: { ...source, parents: ['other'] } }])
    assert.throws(() => verifyHandoff({ ...record, ...changes }, plan, source, 123));
  verifyHandoff({ ...record, target: tester, releaseIds: ['win'] },
    { tag: tester, clients: [{ releaseId: 'win' }] }, source, 123);
});
