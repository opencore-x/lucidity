import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { digest, kitFiles, kitInputs, materializeLibraries, writeLaunchers } from './kit.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'lucidity-kit-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'app.exe'), 'installer');
  await writeFile(join(root, 'agent.tgz'), 'agent');
  const source = { commit: 'a'.repeat(40), tree: 'b'.repeat(40), dirty: false };
  const desktop = { ...source, platform: 'windows', arch: 'x64', signing: 'test-only', version: '0.1.0',
    files: [{ path: 'app.exe', sha512: await digest(join(root, 'app.exe'), 'sha512', 'base64') }] };
  const agent = { name: '@opencorelabs/lucidity', version: '0.9.6', filename: 'agent.tgz', source,
    integrity: `sha512-${await digest(join(root, 'agent.tgz'), 'sha512', 'base64')}` };
  const save = async () => {
    await writeFile(join(root, 'artifact.json'), JSON.stringify(desktop));
    await writeFile(join(root, 'pack-report.json'), JSON.stringify(agent));
  };
  await save();
  return { root, desktop, agent, save };
}

test('pairs installer and daemon from one clean source revision and verifies their bytes', async t => {
  const { root } = await fixture(t);
  assert.equal((await kitInputs(root, root)).agentVersion, '0.9.6');
  await writeFile(join(root, 'agent.tgz'), 'modified');
  await assert.rejects(kitInputs(root, root), /checksum mismatch/);
});

test('rejects mixed revisions, unreviewed source, wrong platform and escaped artifact paths', async t => {
  const { root, desktop, agent, save } = await fixture(t);
  for (const field of ['commit', 'tree']) {
    const value = agent.source[field];
    agent.source[field] = 'c'.repeat(40); await save();
    await assert.rejects(kitInputs(root, root), /same clean source/);
    agent.source[field] = value;
  }
  agent.source.dirty = true; await save();
  await assert.rejects(kitInputs(root, root), /same clean source/);
  agent.source.dirty = false; desktop.platform = 'macos'; await save();
  await assert.rejects(kitInputs(root, root), /Windows x64/);
  desktop.platform = 'windows'; agent.filename = '../agent.tgz'; await save();
  await assert.rejects(kitInputs(root, root), /one installer/);
});

test('kit inventory rejects local credentials and external directory links', async t => {
  const { root } = await fixture(t);
  await mkdir(join(root, '.codex'));
  await assert.rejects(kitFiles(root), /Local configuration/);
  await rm(join(root, '.codex'), { recursive: true });
  const outside = await mkdtemp(join(tmpdir(), 'lucidity-kit-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await symlink(outside, join(root, 'external'), 'junction');
  await assert.rejects(kitFiles(root), /Non-portable/);
});

test('launchers are relative to their folder and preserve process failures', async t => {
  const { root } = await fixture(t);
  await writeLaunchers(root, 'app.exe');
  const start = await readFile(join(root, 'Start-Agent.cmd'), 'utf8');
  assert.match(start, /set "KIT=%~dp0"/);
  assert.match(start, /DisableDelayedExpansion/);
  assert.match(start, /--deliver stdout\r\nset "RESULT=%ERRORLEVEL%"/);
  assert.match(start, /exit \/b %RESULT%/);
  assert.doesNotMatch(start, /LucidityAcceptance|ExecutionPolicy|install --global/);
});

test('materialized npm libraries survive removal of their original link targets', async t => {
  const { root } = await fixture(t);
  const target = join(root, 'vendor/library');
  await mkdir(target, { recursive: true });
  await writeFile(join(target, 'index.js'), 'export const value = 42;');
  await symlink(target, join(root, 'library'), 'junction');
  await materializeLibraries(root);
  await rm(join(root, 'vendor'), { recursive: true });
  assert.equal(await readFile(join(root, 'library/index.js'), 'utf8'), 'export const value = 42;');
  assert.ok((await kitFiles(root)).includes('library/index.js'));
});

test('external npm junctions are rejected without modifying their targets', async t => {
  const { root } = await fixture(t);
  const outside = await mkdtemp(join(tmpdir(), 'lucidity-kit-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(join(outside, 'private.txt'), 'keep');
  await symlink(outside, join(root, 'library'), 'junction');
  await assert.rejects(materializeLibraries(root), /outside the kit/);
  assert.equal(await readFile(join(outside, 'private.txt'), 'utf8'), 'keep');
});
