import assert from 'node:assert/strict';
import test from 'node:test';
import { feed, repo, tester } from './candidate.mjs';
import { assertReleaseTarget, publish, publishChannels, verifyHandoff, verifyReleaseVersion } from './publish.mjs';

function fixture(windows = false) {
  const file = name => ({ name, size: 100, digest: 'sha256:' + name, state: 'uploaded' });
  const plan = { tag: windows ? tester : 'desktop-v1.0.1', version: '1.0.1', commit: 'approved',
    files: (windows ? [feed, 'setup.exe', 'sums'] : ['arm.dmg', 'intel.dmg', 'sums']).map(file) };
  const previous = { ...file(feed), digest: 'sha256:previous' };
  const release = { tagName: plan.tag, isDraft: !windows, isPrerelease: windows, body: 'Previous notes',
    assets: windows ? [previous, file('older.exe')] : [] };
  const history = [];
  const ops = {
    notes: 'Approved notes',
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
    finish: () => { history.push('finish'); release.isDraft = false; release.body = ops.notes; },
    wait: async () => history.push('wait'),
    backup: async () => previous,
  };
  return { plan, release, ops, history, previous };
}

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
  const plan = { tag: draft.tagName, commit: 'approved' };
  const ref = 'refs/tags/' + plan.tag;
  const published = { ...draft, isDraft: false };
  assertReleaseTarget(plan, undefined, '');
  assertReleaseTarget(plan, undefined, 'approved\t' + ref);
  assertReleaseTarget(plan, draft, '');
  assert.throws(() => assertReleaseTarget(plan, { ...draft, targetCommitish: 'dev' }, ''), /wrong commit/);
  assert.throws(() => assertReleaseTarget(plan, draft, 'dev\t' + ref), /approved commit/);
  for (const release of [undefined, draft, published])
    assertReleaseTarget(plan, release, 'tag-object\t' + ref + '\napproved\t' + ref + '^{}');
  assert.throws(() => assertReleaseTarget(plan, published, ''), /approved commit/);
});

test('Windows switches the feed last and keeps older downloads and prerelease status', async () => {
  const { ops, plan, history, release } = fixture(true);
  ops.verifyTarget = () => assert.fail('The published tester tag stays on its original commit');
  await publish(plan, ops);
  assert.deepEqual(history, ['setup.exe', 'sums', 'guard', feed, 'finish']);
  assert(release.assets.some(a => a.name === 'older.exe'));
  assert(release.isPrerelease);
  await publish(plan, ops);
  assert.deepEqual(history.slice(5), ['guard']);
});

test('a matching tester feed still requires approved notes and final readback', async () => {
  const { ops, plan, release, history } = fixture(true);
  release.assets = [...plan.files];
  await publish(plan, ops);
  assert.deepEqual(history, ['guard', 'finish']);
  assert.equal(release.body, ops.notes);
  ops.notes = 'Revised notes';
  ops.finish = () => history.push('lost edit');
  await assert.rejects(publish(plan, ops), /notes/);
  assert.deepEqual(history.slice(2), ['guard', 'lost edit']);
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

function channels() {
  const mac = fixture(), windows = fixture(true), operations = [];
  for (const [name, { ops }] of [['mac', mac], ['windows', windows]]) {
    const { finish, send } = ops;
    ops.finish = plan => { operations.push(name + ':finish'); finish(plan); };
    ops.send = (tag, file, replace) => {
      operations.push(name + ':' + file.name);
      return send(tag, file, replace);
    };
  }
  const urls = [`https://github.com/${repo}/releases/download/${mac.plan.tag}/arm.dmg`,
    `https://github.com/${repo}/releases/download/${mac.plan.tag}/intel.dmg`,
    `https://github.com/${repo}/releases/download/${windows.plan.tag}/setup.exe`];
  return { mac, windows, operations, urls };
}

const anchorPage = urls => new Response(urls.map(url => `<a href="${url}">Download</a>`).join(''));
const noWebsite = { get: () => assert.fail('Website check started early'), wait: () => assert.fail('Website retry started early') };
const writes = ['mac:arm.dmg', 'mac:intel.dmg', 'mac:sums', 'mac:finish',
  'windows:setup.exe', 'windows:sums', 'windows:' + feed, 'windows:finish'];

test('a lost Windows publication response resumes with no writes and one website check', async () => {
  const { mac, windows, operations, urls } = channels();
  const { ops, release } = windows;
  ops.exists = () => false;
  ops.create = () => {
    operations.push('windows:draft');
    ops.exists = () => true;
    release.isDraft = true;
    release.assets = [];
    release.body = ops.notes;
  };
  const finish = ops.finish;
  ops.finish = plan => { finish(plan); throw Error('lost response'); };
  await assert.rejects(publishChannels(mac, windows, noWebsite), /lost response/);
  assert.deepEqual(operations, [...writes.slice(0, 4), 'windows:draft', ...writes.slice(4)]);
  operations.length = 0;
  ops.finish = finish;
  let requests = 0;
  await publishChannels(mac, windows, { get: async () => { requests++; return anchorPage(urls); } });
  assert.equal(requests, 1);
  assert.deepEqual(operations, []);
});

test('stale website links cannot delay the Windows feed switch', async () => {
  const { mac, windows, operations, urls } = channels();
  let requests = 0;
  await publishChannels(mac, windows, {
    get: async () => {
      assert.deepEqual(operations, writes);
      return anchorPage(++requests === 1 ? urls.slice(0, 2) : urls);
    },
    wait: async ms => assert.equal(ms, 60_000),
  });
  assert.equal(requests, 2);
});

test('both channels must validate before any GitHub write', async () => {
  const { mac, windows, operations } = channels();
  windows.ops.backup = async () => { throw Error('Windows feed cannot be backed up'); };
  await assert.rejects(publishChannels(mac, windows, noWebsite), /cannot be backed up/);
  assert.deepEqual(operations, []);
});

test('a conflicting orphan tag or failed lookup stops both channels before any write', async () => {
  for (const scenario of ['mac', 'windows', 'lookup']) {
    const { mac, windows, operations } = channels();
    const { ops } = scenario === 'mac' ? mac : windows;
    ops.exists = () => false;
    ops.create = () => operations.push('draft');
    ops.verifyTarget = (plan, release) => {
      if (scenario === 'lookup') throw Error('lookup failed');
      const ref = 'refs/tags/' + plan.tag;
      const refs = scenario === 'mac' ? 'wrong\t' + ref : 'approved\t' + ref + '\nwrong\t' + ref + '^{}';
      assertReleaseTarget(plan, release, refs);
    };
    await assert.rejects(publishChannels(mac, windows, noWebsite), /approved commit|lookup failed/);
    assert.deepEqual(operations, []);
  }
});

test('a tag that appears after validation is checked again before creating the draft', async () => {
  const { mac, windows, operations } = channels();
  mac.ops.exists = () => false;
  mac.ops.create = () => operations.push('draft');
  let checks = 0;
  mac.ops.verifyTarget = (plan, release) =>
    assertReleaseTarget(plan, release, ++checks === 1 ? '' : 'wrong\trefs/tags/' + plan.tag);
  await assert.rejects(publishChannels(mac, windows, noWebsite), /approved commit/);
  assert.deepEqual(operations, []);
});

test('Mac GitHub failure or failed Latest readback stops Windows and website verification', async () => {
  for (const failWrite of [true, false]) {
    const { mac, windows, operations } = channels();
    if (failWrite) mac.ops.finish = () => { throw Error('Mac release write failed'); };
    else mac.ops.latest = () => 'older';
    await assert.rejects(publishChannels(mac, windows, noWebsite),
      failWrite ? /Mac release write failed/ : /older/);
    assert.deepEqual(operations, failWrite ? writes.slice(0, 3) : writes.slice(0, 4));
  }
});

test('a Windows feed change while Mac publishes stops the tester update', async () => {
  const { mac, windows, operations } = channels();
  const finish = mac.ops.finish;
  mac.ops.finish = plan => {
    finish(plan);
    windows.release.assets[0] = { ...windows.release.assets[0], digest: 'unexpected-current-feed' };
  };
  await assert.rejects(publishChannels(mac, windows, noWebsite),
    /Windows feed changed after validation/);
  assert.deepEqual(operations, writes.slice(0, 4));
});

test('website verification requires all three exact links on one page and a timeout never repeats a write', async () => {
  const { mac, windows, operations, urls } = channels();
  let requests = 0, waits = 0;
  const pages = [urls.slice(0, 2), urls.slice(2), [...urls.slice(0, 2), urls[2] + '.old']];
  await assert.rejects(publishChannels(mac, windows, {
    get: async () => {
      assert.deepEqual(operations, writes);
      const links = pages[requests++ % pages.length];
      // Seeing the exact URL as text is not evidence of a download link.
      return new Response((await anchorPage(links).text()) + `<p>${urls[2]}</p>`);
    },
    wait: async ms => { assert.equal(ms, 60_000); waits++; },
  }), /Both GitHub channels were verified.*without rerunning publication/);
  assert.deepEqual(operations, writes);
  assert.equal(requests, 12);
  assert.equal(waits, 11);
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
