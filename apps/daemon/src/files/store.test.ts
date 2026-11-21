import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { FileUploadCommandSchema, CodeRequestSchema, FILE_UPLOAD_CHUNK_BYTES } from '@lucidity/shared';
import { FileStore } from './store.js';

async function fixture(t: any) {
  const root = await mkdtemp(join(tmpdir(), 'lucidity-files-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, store: new FileStore(root) };
}
function start(bytes: Buffer) {
  return { action: 'start' as const, fileId: randomUUID(), name: 'Report.pdf', mediaType: 'application/pdf',
    size: bytes.length, md5: createHash('md5').update(bytes).digest('hex') };
}
test('prepared images retain vision bytes and reject unfinished or document uploads', async t => {
  const { store } = await fixture(t);
  const bytes = Buffer.from('prepared image bytes');
  const meta = { ...start(bytes), name: 'Screenshot.png', mediaType: 'image/png' };
  await store.command(meta);
  await assert.rejects(store.images([meta.fileId]), /Finish uploading/);
  await store.command({ action: 'chunk', fileId: meta.fileId, offset: 0, base64: bytes.toString('base64') });
  await store.command({ action: 'finish', fileId: meta.fileId });
  assert.deepEqual(await store.images([meta.fileId]), [{ name: meta.name, mediaType: meta.mediaType, dataBase64: bytes.toString('base64') }]);
  const document = start(bytes);
  await store.command(document);
  await store.command({ action: 'chunk', fileId: document.fileId, offset: 0, base64: bytes.toString('base64') });
  await store.command({ action: 'finish', fileId: document.fileId });
  await assert.rejects(store.images([document.fileId]), /not a prepared image/);
});
test('PDF above 10 MB resumes after restart, deduplicates chunks and is verified before chat', async t => {
  const { root, store } = await fixture(t);
  const bytes = Buffer.alloc(11 * 1024 * 1024, 0x61), meta = start(bytes);
  await store.command(meta);
  await assert.rejects(store.context([meta.fileId]), /Finish uploading/);
  await assert.rejects(store.metadata([meta.fileId]), /incomplete/);
  const first = { action: 'chunk' as const, fileId: meta.fileId, offset: 0,
    base64: bytes.subarray(0, FILE_UPLOAD_CHUNK_BYTES).toString('base64') };
  await store.command(first);
  assert.equal((await store.command(first)).offset, FILE_UPLOAD_CHUNK_BYTES);
  await assert.rejects(store.command({ ...first, base64: Buffer.alloc(FILE_UPLOAD_CHUNK_BYTES).toString('base64') }), /differs/);
  await assert.rejects(store.command({ ...first, offset: FILE_UPLOAD_CHUNK_BYTES + 1 }), /position/);
  await assert.rejects(store.command({ action: 'finish', fileId: meta.fileId }), /incomplete/);
  const restarted = new FileStore(root);
  assert.equal((await restarted.command(meta)).offset, FILE_UPLOAD_CHUNK_BYTES);
  await assert.rejects(restarted.command({ ...meta, md5: '0'.repeat(32) }), /changed/);
  for (let offset = FILE_UPLOAD_CHUNK_BYTES; offset < bytes.length; offset += FILE_UPLOAD_CHUNK_BYTES)
    await restarted.command({ ...first, offset, base64: bytes.subarray(offset, offset + FILE_UPLOAD_CHUNK_BYTES).toString('base64') });
  assert.equal((await restarted.command({ action: 'finish', fileId: meta.fileId })).ready, true);
  assert.equal((await restarted.command(meta)).ready, true);
  assert.equal((await restarted.command({ action: 'finish', fileId: meta.fileId })).ready, true);
  assert.deepEqual(await readFile(join(root, meta.fileId, 'content.pdf')), bytes);
  assert.equal((await stat(join(root, meta.fileId, 'content.pdf'))).mode & 0o777, 0o600);
  assert.match(await restarted.context([meta.fileId]), /Report.pdf/);
  const { action: _action, ...metadata } = meta;
  assert.deepEqual(await restarted.metadata([meta.fileId]), [metadata], 'editing returns metadata without computer paths or document bytes');
  const other = await fixture(t);
  await assert.rejects(other.store.context([meta.fileId]), /no longer/);
});
test('checksum mismatch never publishes a completed file; cancel removes partial bytes', async t => {
  const { root, store } = await fixture(t), meta = start(Buffer.from('hello'));
  await store.command(meta);
  await store.command({ action: 'chunk', fileId: meta.fileId, offset: 0, base64: Buffer.from('wrong').toString('base64') });
  await assert.rejects(store.command({ action: 'finish', fileId: meta.fileId }), /differs from the original/);
  await assert.rejects(store.context([meta.fileId]), /Finish uploading/);
  await store.command({ action: 'cancel', fileId: meta.fileId });
  await assert.rejects(stat(join(root, meta.fileId)), { code: 'ENOENT' });
});
test('recovers both creation and publication crashes and expires abandoned uploads', async t => {
  const { root, store } = await fixture(t), bytes = Buffer.from('pdf'), meta = start(bytes);
  const dir = join(root, meta.fileId);
  await mkdir(dir); await writeFile(join(dir, 'upload.part'), '');
  await store.command(meta);
  await writeFile(join(dir, 'content.pdf'), bytes);
  assert.equal((await store.command(meta)).ready, true);
  const old = start(bytes), oldDir = join(root, old.fileId);
  await mkdir(oldDir);
  await writeFile(join(oldDir, 'manifest.json'), JSON.stringify({ ...old, created: 1, ready: false }));
  await store.command(start(bytes));
  await assert.rejects(stat(oldDir), { code: 'ENOENT' });
});
test('quota reserves declared sizes even before bytes arrive', async t => {
  const { store } = await fixture(t);
  for (let n = 0; n < 10; n++) await store.command({ ...start(Buffer.from('x')), size: 100 * 1024 * 1024 });
  await assert.rejects(store.command({ ...start(Buffer.from('x')), size: 100 * 1024 * 1024 }), /storage is full/);
});
test('upload IDs, names, chunk bounds and mixed attachment counts are validated', () => {
  const meta = start(Buffer.from('hello'));
  for (const bad of [{ ...meta, fileId: '../outside' }, { ...meta, name: '../outside' },
    { ...meta, size: 101 * 1024 * 1024 }, { ...meta, md5: 'bad' },
    { action: 'chunk', fileId: meta.fileId, offset: 0, base64: 'A'.repeat(FILE_UPLOAD_CHUNK_BYTES / 3 * 4 + 4) }])
    assert.equal(FileUploadCommandSchema.safeParse(bad).success, false);
  const req = { id: '019a1234-1234-7123-8123-123456789012', kind: 'code', repoId: 'repo', prompt: 'Read', uploadedFiles: [meta.fileId] };
  assert.deepEqual(CodeRequestSchema.parse(req).uploadedFiles, [meta.fileId]);
  assert.equal(CodeRequestSchema.safeParse({ ...req, uploadedFiles: Array(7).fill(meta.fileId) }).success, false);
  assert.equal(CodeRequestSchema.safeParse({ ...req, images: Array(6).fill({ mediaType: 'image/jpeg', dataBase64: 'YWJj' }) }).success, false);
});
