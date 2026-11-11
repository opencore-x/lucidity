import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { NotesService, type NoteVault, type NoteFile, type NoteSave, type NoteIndex } from './notesService.js';

async function fixture(t: TestContext) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lucidity-notes-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = path.join(directory, 'vault'); await mkdir(root);
  let account: string | undefined = 'first'; let chosen: string | undefined = root;
  const service = new NotesService({ directory: path.join(directory, 'profile'), account: () => account,
    chooseDirectory: async () => chosen, chooseImport: async () => chosen, chooseExport: async () => chosen, openAttachment: async () => {} });
  const vault = await service.call('noteChooseVault', undefined) as NoteVault;
  return { service, vault, root, directory, account: (value?: string) => { account = value; }, choose: (value?: string) => { chosen = value; } };
}
test('notes share the existing vault, retain Markdown and reject stale writes', async t => {
  const { service, vault, root } = await fixture(t);
  await writeFile(path.join(root, 'hello.md'), '---\ntags: [work]\n---\n# Hello\nOriginal');
  const file = await service.call('noteRead', { vaultId: vault.id, path: 'hello.md' }) as NoteFile;
  assert.match(file.text, /tags: \[work\]/);
  await writeFile(path.join(root, 'hello.md'), '# Changed elsewhere');
  const save = await service.call('noteSave', { vaultId: vault.id, path: file.path, text: 'My draft', version: file.version }) as NoteSave;
  assert.equal(save.ok, false); assert.equal(await readFile(path.join(root, 'hello.md'), 'utf8'), '# Changed elsewhere');
  const created = await service.call('noteSave', { vaultId: vault.id, path: 'new.md', text: '# New', version: null }) as NoteSave;
  assert.equal(created.ok, true);
  const conflict = await service.call('noteSave', { vaultId: vault.id, path: 'new.md', text: 'Overwrite', version: null }) as NoteSave;
  assert.equal(conflict.ok, false);
});
test('notes reject traversal, symlinks, stale vault IDs and signed-out operations', async t => {
  const f = await fixture(t);
  const outside = path.join(f.directory, 'outside'); await mkdir(outside); await writeFile(path.join(outside, 'private.md'), 'Private');
  await symlink(outside, path.join(f.root, 'linked'), 'dir');
  await symlink(path.join(outside, 'private.md'), path.join(f.root, 'linked.md'));
  for (const name of ['../outside/private.md', '/private.md', 'linked/private.md', 'linked.md', 'a\\b.md', '.hidden.md']) {
    await assert.rejects(f.service.call('noteRead', { vaultId: f.vault.id, path: name }));
    await assert.rejects(f.service.call('noteSave', { vaultId: f.vault.id, path: name, text: 'Unsafe', version: null }));
  }
  await assert.rejects(f.service.call('noteRead', { vaultId: 'a'.repeat(64), path: 'new.md' }), /vault changed/);
  f.account('second'); assert.equal(await f.service.call('noteVault', undefined), null);
  f.account(); await assert.rejects(f.service.call('noteVault', undefined), /Sign in/);
  assert.equal(await readFile(path.join(outside, 'private.md'), 'utf8'), 'Private');
});
test('search finds content and folders but skips hidden files and linked directories', async t => {
  const { service, vault, root } = await fixture(t);
  await mkdir(path.join(root, 'Projects')); await mkdir(path.join(root, '.private'));
  await writeFile(path.join(root, 'Projects', 'a.md'), '# A\nSearchable phrase');
  await writeFile(path.join(root, '.private', 'secret.md'), 'Searchable phrase');
  const list = await service.call('noteList', { vaultId: vault.id, query: 'phrase' }) as NoteIndex;
  assert.deepEqual(list.notes.map(n => n.path), ['Projects/a.md']);
  assert.deepEqual(list.folders, ['', 'Projects']);
});
test('concurrent saves serialize and a cancelled picker does not replace the vault', async t => {
  const f = await fixture(t);
  const created = await f.service.call('noteSave', { vaultId: f.vault.id, path: 'a.md', text: 'Original', version: null }) as Extract<NoteSave, { ok: true }>;
  const saves = await Promise.all(['First', 'Second'].map(text => f.service.call('noteSave', { vaultId: f.vault.id, path: 'a.md', text, version: created.file.version }))) as NoteSave[];
  assert.deepEqual(saves.map(s => s.ok), [true, false]);
  f.choose(); assert.equal(await f.service.call('noteChooseVault', undefined), null);
  assert.deepEqual(await f.service.call('noteVault', undefined), f.vault);
});
test('imports never overwrite files and executable attachments are rejected', async t => {
  const f = await fixture(t), source = path.join(f.directory, 'import.md'); await writeFile(source, '# Imported'); f.choose(source);
  const input = { vaultId: f.vault.id, folder: '' };
  assert.deepEqual(await f.service.call('noteImport', input), { path: 'import.md' });
  await assert.rejects(f.service.call('noteImport', input), /already exists/);
  f.choose(path.join(f.directory, 'evil.html')); await writeFile(path.join(f.directory, 'evil.html'), '<script>evil()</script>');
  await assert.rejects(f.service.call('noteImport', { ...input, attachment: true }), /supported file/);
});
