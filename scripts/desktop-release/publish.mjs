import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { assertRelease, command, root } from '../prerelease/verify.mjs';
import { candidate, checkCatalog, feed, identity, repo, smallFile, tester } from './candidate.mjs';

const matches = (asset, file) => asset?.state === 'uploaded' && asset.digest === file.digest && asset.size === file.size;
const assetFor = (release, file) => release.assets.find(a => a.name === file.name);
const empty = asset => asset?.state === 'starter' && asset.size === 0;

function inspect(release, plan, complete = false) {
  assert.equal(release.tagName, plan.tag);
  assert.equal(release.isPrerelease, plan.tag === tester);
  if (plan.tag === tester) assert(!release.isDraft, 'Expected existing Windows tester prerelease');
  else assert(release.assets.every(a => plan.files.some(f => f.name === a.name)), 'Unknown asset in Mac draft');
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

export async function publish(plan, ops) {
  const windows = plan.tag === tester;
  if (!windows && !ops.exists(plan.tag)) ops.create(plan);
  const start = ops.view(plan.tag);
  inspect(start, plan);
  if (!windows && !start.isDraft) {
    assert.equal(ops.latest(), plan.tag, 'Already published Mac release is no longer Latest');
    return;
  }
  const metadata = plan.files.find(file => file.name === feed);
  let previous;
  if (windows && !matches(assetFor(start, metadata), metadata)) {
    previous = await ops.backup(assetFor(start, metadata), plan.version);
  }
  for (const file of plan.files) if (file !== metadata) await upload(plan, file, ops);
  await ops.guard();
  const ready = ops.view(plan.tag);
  inspect(ready, plan);
  assert(plan.files.every(f => f === metadata || matches(assetFor(ready, f), f)), 'Missing uploaded file');
  if (windows && !matches(assetFor(ready, metadata), metadata)) {
    try {
      assert(previous, 'Windows feed disappeared during publication');
      await upload(plan, metadata, ops, previous);
    } catch (error) {
      const current = assetFor(ops.view(tester), metadata);
      if (previous && (!current || empty(current))) await upload(plan, previous, ops);
      throw error;
    }
  }
  inspect(ops.view(plan.tag), plan, true);
  ops.finish(plan);
  const result = ops.view(plan.tag);
  inspect(result, plan, true);
  assert(!result.isDraft);
  if (!windows) assert.equal(ops.latest(), plan.tag);
}

function github(notes, backupDir, guard) {
  function gh(...args) {
    return execFileSync('gh', ['release', ...args, '--repo', repo], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 4 * 1024 * 1024,
    });
  }
  return {
    guard, wait: pause,
    exists: tag => JSON.parse(gh('list', '--limit', '100', '--json', 'tagName')).some(r => r.tagName === tag),
    view: tag => JSON.parse(gh('view', tag, '--json', 'tagName,isDraft,isPrerelease,assets')),
    latest: () => JSON.parse(gh('view', '--json', 'tagName')).tagName,
    create: p => gh('create', p.tag, '--draft', '--title', 'Lucidity Build ' + p.version + ' for macOS', '--notes', notes),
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
      ? ['--prerelease', '--latest=false'] : ['--draft=false', '--latest'])),
  };
}

function newer(version, previous) {
  const parts = previous.split('.').map(Number);
  const diff = version.split('.').map((n, i) => Number(n) - parts[i]);
  return diff.find(n => n !== 0) > 0;
}

export function parseArgs(args) {
  const [channel, folder, notesFile, keysFile, ...inputs] = args;
  const apply = inputs.at(-1) === '--publish';
  if (apply) inputs.pop();
  const windows = channel === tester;
  assert(['mac-only', tester].includes(channel) && inputs.length === (windows ? 1 : 2) && [folder, notesFile, keysFile, ...inputs].every(a => a && !a.startsWith('-')),
    'Usage: node scripts/desktop-release/publish.mjs mac-only|windows-tester DIRECTORY NOTES PUBLIC_KEYS RECEIPT... [--publish]');
  return { windows, folder, notesFile, keysFile, inputs, apply };
}

export async function verifyWebsite(plan, get = fetch, wait = pause) {
  const urls = plan.files.filter(f => /\.(exe|dmg)$/.test(f.name))
    .map(f => `https://github.com/${repo}/releases/download/${plan.tag}/${f.name}`);
  assert.equal(urls.length, plan.tag === tester ? 1 : 2);
  for (let attempt = 0; attempt <= 11; attempt++) {
    if (attempt) await wait(60000);
    try {
      const page = await get('https://lucidity.build/', { signal: AbortSignal.timeout(15000) });
      if (!page.ok) continue;
      const html = await page.text();
      if (urls.every(url => html.includes(url))) return;
    } catch (error) { console.warn(error.message); }
  }
  throw Error('GitHub publication succeeded. Website links still need verification.');
}

export function verifyHandoff(record, plan, source, runId) {
  assert.equal(record.target, plan.tag === tester ? tester : 'mac-only', 'Wrong packaging channel');
  assert(Number.isSafeInteger(runId) && runId > 0 && record.runId === runId, 'Wrong prerelease run');
  assert.deepEqual(record.source, source, 'Packaging source changed');
  assert.deepEqual([...record.releaseIds].sort(), plan.clients.map(c => c.releaseId).sort(), 'Wrong packaged installers');
}

async function run(args) {
  const { windows, folder, notesFile, keysFile, inputs, apply } = parseArgs(args);
  const commit = command('git', ['rev-parse', 'HEAD']);
  const tree = command('git', ['rev-parse', 'HEAD^{tree}']);
  const version = JSON.parse(await smallFile(join(root, 'apps/desktop/package.json'))).version;
  const daemon = JSON.parse(await smallFile(join(root, 'npm/package.json'))).version;
  assert(notesFile.endsWith('.md'), 'Supply reviewed public release notes in Markdown');
  const notes = await smallFile(notesFile);
  assert(notes.trim() && !notes.includes('PRIVATE KEY---'), 'Invalid public release notes');
  const plan = await candidate({ windows, version, commit, tree, directory: resolve(folder), receipts: inputs });
  if (windows) assert(plan.files.some(f => f.name === 'Lucidity-Build-' + version + '-windows-x64.exe'),
    'Website requires the Lucidity Build tester filename');
  const keys = JSON.parse(await smallFile(keysFile));
  const { verifyReleaseManifest } = await import('../../apps/daemon/dist/updates/releases.js');
  async function guard() {
    const approval = assertRelease('desktop');
    assert.equal(approval.tree, tree);
    const parents = command('git', ['show', '-s', '--format=%P', commit]).split(' ');
    const record = JSON.parse(await smallFile(resolve(folder, '..', 'checked.json')));
    verifyHandoff(record, plan, { commit, tree, parents, version, daemon }, approval.runId);
    if (approval.pr === null) assert.equal(approval.commit, commit);
    else assert.deepEqual(parents, [approval.base, approval.head]);
    assert.equal(command('git', ['rev-parse', 'HEAD']), commit);
    const feeds = await Promise.all(['build', 'my'].map(async domain => {
      const url = 'https://api.lucidity.' + domain + '/computer-releases/catalogs/internal.json';
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000) });
      assert.equal(response.status, 200);
      return response.text();
    }));
    assert.equal(feeds[0], feeds[1], 'Public catalogs disagree');
    const { manifest } = verifyReleaseManifest(feeds[0], { keys, channel: 'internal' });
    checkCatalog(manifest, plan.clients, daemon);
    if (!windows) {
      const latest = github(notes).latest();
      assert(latest === plan.tag || (/^desktop-v\d+\.\d+\.\d+$/.test(latest) && newer(version, latest.slice(9))),
        'Refusing Mac downgrade');
    }
  }
  await guard();
  console.log(plan.tag, version, commit, plan.files.map(f => f.name));
  if (!apply) return console.log('Checks passed. No files uploaded.');
  const scratch = await mkdtemp(join(tmpdir(), 'lucidity-feed-'));
  try { await publish(plan, github(notes, scratch, guard)); }
  catch (error) {
    console.error('Stopped. Retained any previous feed for recovery in ' + scratch);
    throw error;
  }
  await rm(scratch, { recursive: true });
  console.log('Verified GitHub release. Checking website links as caches refresh.');
  await verifyWebsite(plan);
  console.log('Verified publication of ' + plan.tag);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
