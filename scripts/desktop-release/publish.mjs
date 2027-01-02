import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { command } from '../prerelease/verify.mjs';
import { feed, identity, repo, smallFile, tester } from './candidate.mjs';

const matches = (asset, file) => asset?.state === 'uploaded' && asset.digest === file.digest && asset.size === file.size;
const assetFor = (release, file) => release.assets.find(a => a.name === file.name);
const empty = asset => asset?.state === 'starter' && asset.size === 0;
// Both frozen legacy feeds end at 0.7.0. A manual migration still needs a
// higher version for the installed package to accept it as an upgrade.
const legacyVersion = '0.7.0';

function inspect(release, plan, complete = false) {
  assert.equal(release.tagName, plan.tag);
  assert.equal(release.isPrerelease, plan.tag === tester);
  if (plan.tag !== tester || release.isDraft)
    assert(release.assets.every(a => plan.files.some(f => f.name === a.name)), 'Unknown asset in Desktop release');
  for (const file of plan.files) {
    const found = assetFor(release, file);
    if (matches(found, file)) continue;
    if (complete || (!release.isDraft && plan.tag !== tester)) throw Error('Incomplete release: ' + file.name);
    if (found && !empty(found) && file.name !== feed) throw Error('Immutable asset differs: ' + file.name);
  }
}

// An upload can succeed remotely despite a local timeout. Read back before
// retrying. Only an empty starter left by GitHub can replace a versioned asset.
async function upload(plan, file, ops, previous) {
  for (let i = 0; ; i++) {
    if (i && i < 4) await ops.wait(5000 * i);
    const release = ops.view(plan.tag);
    inspect(release, plan);
    const found = assetFor(release, file);
    if (matches(found, file)) return;
    assert(i < 4, 'Upload failed: ' + file.name);
    if (file.name === feed && found && !empty(found))
      assert(previous && matches(found, previous), 'Windows feed changed during publication');
    if (await ops.send(plan.tag, file, !!found)) {
      const after = ops.view(plan.tag);
      inspect(after, plan);
      if (matches(assetFor(after, file), file)) return;
    }
  }
}

function inspectStart(plan, ops, start) {
  inspect(start, plan);
  if (plan.tag !== tester || start.isDraft) ops.verifyTarget(plan, start);
  if (plan.tag !== tester && !start.isDraft)
    assert.equal(ops.latest(), plan.tag, 'Already published Mac release is no longer Latest');
}

async function previousWindowsFeed(plan, ops, release, metadata) {
  const current = assetFor(release, metadata);
  if (matches(current, metadata)) return;
  if (release.isDraft) assert(!current || empty(current), 'Windows draft has different feed metadata');
  else return ops.backup(current, plan.version);
}

async function prevalidate(plan, ops) {
  await ops.guard();
  const metadata = plan.files.find(file => file.name === feed);
  if (plan.tag === tester) assert(metadata, 'Missing Windows feed');
  if (!ops.exists(plan.tag)) {
    ops.verifyTarget(plan);
    return { exists: false };
  }
  const start = ops.view(plan.tag);
  inspectStart(plan, ops, start);
  const previous = plan.tag === tester ? await previousWindowsFeed(plan, ops, start, metadata) : undefined;
  return { exists: true, isDraft: start.isDraft, previous };
}

export async function publish(plan, ops, prepared) {
  const windows = plan.tag === tester;
  const exists = ops.exists(plan.tag);
  if (prepared) assert.equal(exists, prepared.exists, 'Desktop release appeared or disappeared after validation');
  if (!exists) {
    ops.verifyTarget(plan);
    ops.create(plan);
  }
  const start = ops.view(plan.tag);
  if (prepared?.exists) assert.equal(start.isDraft, prepared.isDraft, 'Desktop release visibility changed after validation');
  inspectStart(plan, ops, start);
  if (!windows && !start.isDraft) return;
  const metadata = plan.files.find(file => file.name === feed);
  if (windows) assert(metadata, 'Missing Windows feed');
  let previous;
  if (windows) {
    if (!prepared || start.isDraft) previous = await previousWindowsFeed(plan, ops, start, metadata);
    else if (!matches(assetFor(start, metadata), metadata)) {
      previous = prepared.previous;
      assert(previous && matches(assetFor(start, metadata), previous), 'Windows feed changed after validation');
    }
  }
  for (const file of plan.files) if (file !== metadata) await upload(plan, file, ops);
  await ops.guard();
  const ready = ops.view(plan.tag);
  inspect(ready, plan);
  assert.equal(ready.isDraft, start.isDraft, 'Desktop release visibility changed during publication');
  if (!windows || start.isDraft) ops.verifyTarget(plan, ready);
  assert(plan.files.every(f => f === metadata || matches(assetFor(ready, f), f)), 'Missing uploaded file');
  if (windows && !matches(assetFor(ready, metadata), metadata)) {
    try {
      assert(start.isDraft || previous, 'Windows feed disappeared during publication');
      await upload(plan, metadata, ops, previous);
    } catch (error) {
      const current = assetFor(ops.view(tester), metadata);
      if (previous && (!current || empty(current))) await upload(plan, previous, ops);
      throw error;
    }
  }
  const complete = ops.view(plan.tag);
  inspect(complete, plan, true);
  assert.equal(complete.isDraft, start.isDraft, 'Desktop release visibility changed during publication');
  // The last edit may have succeeded even if the runner lost its response.
  if (!windows || complete.isDraft || complete.body !== ops.notes) ops.finish(plan);
  const result = ops.view(plan.tag);
  inspect(result, plan, true);
  assert.equal(result.isDraft, false);
  if (windows) assert.equal(result.body, ops.notes, 'Windows tester notes differ from the approved release');
  if (!windows || start.isDraft) ops.verifyTarget(plan, result);
  if (!windows) assert.equal(ops.latest(), plan.tag);
}

function github(notes, backupDir, guard) {
  function gh(...args) {
    return execFileSync('gh', ['release', ...args, '--repo', repo], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 4 * 1024 * 1024,
    });
  }
  function releases() {
    const entries = execFileSync('gh', ['api', '--paginate', `repos/${repo}/releases?per_page=100`,
      '--jq', '.[] | {tagName: .tag_name, isDraft: .draft, isPrerelease: .prerelease}'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 4 * 1024 * 1024 });
    return entries.trim() ? entries.trim().split('\n').map(line => JSON.parse(line)) : [];
  }
  return {
    guard, notes, wait: pause,
    exists: tag => releases().some(r => r.tagName === tag),
    releases,
    view: tag => JSON.parse(gh('view', tag, '--json', 'tagName,isDraft,isPrerelease,assets,targetCommitish,body')),
    latest: () => JSON.parse(gh('view', '--json', 'tagName')).tagName,
    create: p => gh('create', p.tag, '--draft', '--target', p.commit, '--latest=false',
      ...(p.tag === tester ? ['--prerelease', '--title', 'Lucidity Build Windows tester']
        : ['--title', 'Lucidity Build ' + p.version + ' for macOS']),
      '--notes', notes),
    verifyTarget(plan, release) {
      const ref = 'refs/tags/' + plan.tag;
      const output = command('git', ['ls-remote', '--tags', `https://github.com/${repo}.git`, ref, ref + '^{}']);
      assertReleaseTarget(plan, release, output);
    },
    async backup(current, version) {
      assert(current?.state === 'uploaded' && current.size < 65536, 'Windows feed missing or invalid');
      const path = join(backupDir, feed);
      gh('download', tester, '--pattern', feed, '--dir', backupDir);
      const previous = { name: feed, path, ...await identity(path) };
      assert(matches(current, previous), 'Windows feed changed during backup');
      const old = /^version: (\d+\.\d+\.\d+)\s*$/m.exec(await smallFile(path))?.[1];
      assert(old && newer(version, old), 'Refusing Windows downgrade or same-version replacement');
      return previous;
    },
    async send(tag, file, replace) {
      assert.deepEqual(await identity(file.path), { size: file.size, digest: file.digest }, 'Local asset changed');
      try { gh('upload', tag, file.path, ...(replace ? ['--clobber'] : [])); return true; }
      catch { console.warn('Checking upload result for ' + file.name); }
    },
    finish: p => gh('edit', p.tag, '--notes', notes, ...(p.tag === tester
      ? ['--draft=false', '--prerelease', '--latest=false'] : ['--draft=false', '--latest'])),
  };
}

export function assertReleaseTarget({ tag, commit }, release, refs) {
  if (refs === '' && (!release || release.isDraft)) {
    if (release) assert.equal(release.targetCommitish, commit, 'Desktop draft targets the wrong commit');
    return;
  }
  const target = new Map(refs.trim().split('\n').map(line => {
    const [sha, ref] = line.split('\t');
    return [ref, sha];
  }));
  const ref = 'refs/tags/' + tag;
  const tagged = target.get(ref + '^{}') ?? target.get(ref);
  assert.equal(tagged, commit, 'Desktop release tag is not at the approved commit');
}

function newer(version, previous) {
  const parts = previous.split('.').map(Number);
  const diff = version.split('.').map((n, i) => Number(n) - parts[i]);
  return diff.find(n => n !== 0) > 0;
}

export function verifyReleaseVersion(plan, releases) {
  assert(newer(plan.version, legacyVersion), 'Desktop version must exceed the frozen legacy feeds');
  if (plan.tag === tester) return;
  for (const release of releases) {
    const version = /^desktop-v(\d+\.\d+\.\d+)$/.exec(release.tagName)?.[1];
    if (version && !release.isDraft && !release.isPrerelease)
      assert(release.tagName === plan.tag || newer(plan.version, version), 'Refusing Mac downgrade');
  }
}

function websiteUrls(mac, windows) {
  assert.equal(mac.tag, 'desktop-v' + mac.version);
  assert.equal(windows.tag, tester);
  assert.equal(mac.version, windows.version, 'Desktop installer versions differ');
  assert.equal(mac.commit, windows.commit, 'Desktop installer source commits differ');
  const macFiles = mac.files.filter(file => file.name.endsWith('.dmg'));
  const windowsFiles = windows.files.filter(file => file.name.endsWith('.exe'));
  assert(macFiles.length === 2 && windowsFiles.length === 1, 'Expected two Mac DMGs and one Windows EXE');
  const url = (tag, file) => `https://github.com/${repo}/releases/download/${tag}/${file.name}`;
  const urls = [...macFiles.map(file => url(mac.tag, file)), url(windows.tag, windowsFiles[0])];
  assert.equal(new Set(urls).size, 3, 'Expected three distinct installer URLs');
  return urls;
}

async function verifyWebsite(urls, get, wait) {
  for (let attempt = 0; attempt <= 11; attempt++) {
    if (attempt) await wait(60_000);
    try {
      const page = await get('https://lucidity.build/', { signal: AbortSignal.timeout(15_000) });
      if (!page.ok) continue;
      const html = await page.text();
      const links = new Set([...html.matchAll(/<a\b[^>]*?\shref\s*=\s*(["'])(.*?)\1/gi)].map(match => match[2]));
      if (urls.every(url => links.has(url))) return;
    } catch (error) { console.warn(error.message); }
  }
  throw Error('Both GitHub channels were verified. Website links did not refresh together. Read back the Mac Latest release, Windows tester feed and lucidity.build without rerunning publication.');
}

export async function publishChannels(mac, windows, { get = fetch, wait = pause } = {}) {
  const urls = websiteUrls(mac.plan, windows.plan);
  const preparedMac = await prevalidate(mac.plan, mac.ops);
  const preparedWindows = await prevalidate(windows.plan, windows.ops);
  await mac.ops.guard();
  await publish(mac.plan, mac.ops, preparedMac);
  await windows.ops.guard();
  await publish(windows.plan, windows.ops, preparedWindows);
  console.log('Both GitHub channels verified. Checking all three website links together.');
  await verifyWebsite(urls, get, wait);
  console.log('Verified Desktop installer publication.');
}

export async function publishInstallers({ mac, windows, backupDir, guard }) {
  assert(isAbsolute(backupDir), 'Use an absolute Windows feed backup directory');
  await mkdir(backupDir, { mode: 0o700 });
  function channel({ plan, notes }) {
    const ops = github(notes, backupDir, async () => {
      await guard();
      verifyReleaseVersion(plan, plan.tag === tester ? [] : ops.releases());
    });
    return { plan, ops };
  }
  try { await publishChannels(channel(mac), channel(windows)); }
  catch (error) {
    console.error('Any previous Windows feed is retained for recovery in ' + backupDir);
    throw error;
  }
}

export function verifyHandoff(record, plan, source, runId) {
  assert.equal(record.target, plan.tag === tester ? tester : 'mac-only', 'Wrong packaging channel');
  assert(Number.isSafeInteger(runId) && runId > 0 && record.runId === runId, 'Wrong prerelease run');
  assert.deepEqual(record.source, source, 'Packaging source changed');
  assert.deepEqual([...record.releaseIds].sort(), plan.clients.map(c => c.releaseId).sort(), 'Wrong packaged installers');
}
