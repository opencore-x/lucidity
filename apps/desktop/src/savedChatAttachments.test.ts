import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SavedChatAttachments } from './savedChatAttachments.js';
import { attachmentFileError } from './chatImageDownload.js';

test('attachment file failures keep managed and selected paths out of renderer errors', async t => {
  const root = await mkdtemp(join(tmpdir(), 'saved-code-attachment-error-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fallback = 'Could not read the attachment.';
  await assert.rejects(readFile(join(root, 'managed', 'original')).catch(error => {
    throw attachmentFileError(error, fallback);
  }), { message: fallback });
  assert.equal(attachmentFileError(new Error("ENOENT: no such file or directory, open '/daemon/cache/image'"), fallback).message, fallback);
  const denied = new Error('The signed-in account changed.');
  assert.equal(attachmentFileError(denied, fallback), denied);
});

test('only a matching saved file is revealable under its original session key', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'saved-code-attachment-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const managed = join(root, 'cache'), source = join(managed, 'asset'), dest = join(root, 'export.zip');
  await mkdir(managed);
  const bytes = Buffer.from('fixture zip content');
  await writeFile(source, bytes);
  const hash = createHash('sha256').update(bytes).digest('hex');
  const saved = new SavedChatAttachments([managed]);
  assert.equal(await saved.matching('first', hash, bytes.length), undefined);
  await assert.rejects(saved.save('first', source, join(managed, 'export.zip'), () => {}), /outside Lucidity/);
  await symlink(managed, join(root, 'cache-link'), 'dir');
  await assert.rejects(saved.save('first', source, join(root, 'cache-link', 'export.zip'), () => {}), /outside Lucidity/);
  await assert.rejects(saved.save('first', source, dest, () => { throw Error('Account changed'); }), /Account changed/);
  await saved.save('first', source, dest, () => {});
  assert.deepEqual(await readFile(dest), bytes);
  assert.equal(await saved.matching('first', hash, bytes.length), dest);
  assert.equal(await saved.matching('new session', hash, bytes.length), undefined);
  await writeFile(dest, Buffer.alloc(bytes.length));
  assert.equal(await saved.matching('first', hash, bytes.length), undefined);
  await saved.save('first', source, dest, () => {});
  await rename(dest, dest + '.moved');
  assert.equal(await saved.matching('first', hash, bytes.length), undefined);
  await symlink(source, dest, 'file');
  assert.equal(await saved.matching('first', hash, bytes.length), undefined);
  await assert.rejects(saved.save('first', source, dest, () => {}), /regular file/);
});
