import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir, stat, readdir, utimes, symlink } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { uuidv7 } from 'uuidv7';
import { FileUploadCommandSchema, FILE_UPLOAD_MAX_CHUNK_BYTES, FILE_UPLOAD_PIPELINE_DEPTH, ATTACHMENT_READ_CHUNK_BYTES, type FileUploadCommand } from '@lucidity/shared';
import { AttachmentStore } from './store.js';

const ffmpeg = ['ffmpeg', 'ffprobe'].every(binary => spawnSync(binary, ['-version'], { timeout: 5000, stdio: 'ignore' }).status === 0);

async function fixture(t: any, options: { now?: () => number; previews?: boolean; retained?: (requestId: string) => boolean } = { previews: false }) {
  const root = await mkdtemp(join(tmpdir(), 'lucidity-attachments-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, store: new AttachmentStore(root, options) };
}
function start(bytes: Buffer, name = 'Report.pdf', mediaType = 'application/pdf'): Extract<FileUploadCommand, { action: 'start' }> {
  return { action: 'start', fileId: randomUUID(), name, mediaType, size: bytes.length, md5: createHash('md5').update(bytes).digest('hex') };
}
async function upload(store: AttachmentStore, bytes: Buffer, meta = start(bytes)) {
  await store.command(meta);
  for (let offset = 0; offset < bytes.length; offset += FILE_UPLOAD_MAX_CHUNK_BYTES)
    await store.command({ action: 'chunk', fileId: meta.fileId, offset, base64: bytes.subarray(offset, offset + FILE_UPLOAD_MAX_CHUNK_BYTES).toString('base64') });
  return { meta, receipt: await store.command({ action: 'finish', fileId: meta.fileId }) };
}
const retained = (ids: string[]) => (id: string) => ids.includes(id);

test('start receipts advertise pipelining and ready receipts carry the reference', async t => {
  const { store } = await fixture(t);
  const bytes = Buffer.from('hello attachments');
  const meta = { ...start(bytes), caption: 'The quarterly numbers' };
  const first = await store.command(meta);
  assert.deepEqual(first, { fileId: meta.fileId, offset: 0, ready: false, chunkBytes: FILE_UPLOAD_MAX_CHUNK_BYTES, inFlight: FILE_UPLOAD_PIPELINE_DEPTH });
  const chunk = await store.command({ action: 'chunk', fileId: meta.fileId, offset: 0, base64: bytes.toString('base64') });
  assert.deepEqual(chunk, { fileId: meta.fileId, offset: bytes.length, ready: false });
  const done = await store.command({ action: 'finish', fileId: meta.fileId });
  assert.equal(done.ready, true);
  assert.deepEqual(done.attachment, { id: meta.fileId, name: 'Report.pdf', mediaType: 'application/pdf', size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'), origin: 'upload', caption: 'The quarterly numbers' });
  assert.equal((await store.command(meta)).attachment?.id, meta.fileId, 'start on a finished upload returns the reference');
});

test('pipelined chunks are accepted in order, retransmits are compared, and a gap fails every later chunk', async t => {
  const { store } = await fixture(t);
  const bytes = Buffer.alloc(FILE_UPLOAD_MAX_CHUNK_BYTES * 3 + 17, 0x5a), meta = start(bytes);
  await store.command(meta);
  const chunk = (offset: number) => ({ action: 'chunk' as const, fileId: meta.fileId, offset,
    base64: bytes.subarray(offset, offset + FILE_UPLOAD_MAX_CHUNK_BYTES).toString('base64') });
  // Four requests in flight, answered in order.
  const receipts = await Promise.all([0, 1, 2, 3].map(index => store.command(chunk(index * FILE_UPLOAD_MAX_CHUNK_BYTES))));
  assert.deepEqual(receipts.map(r => r.offset), [1, 2, 3].map(n => n * FILE_UPLOAD_MAX_CHUNK_BYTES).concat(bytes.length));
  assert.equal((await store.command(chunk(FILE_UPLOAD_MAX_CHUNK_BYTES))).offset, bytes.length, 'a retransmit is acknowledged at the stored length');
  await assert.rejects(store.command({ ...chunk(FILE_UPLOAD_MAX_CHUNK_BYTES), base64: Buffer.alloc(FILE_UPLOAD_MAX_CHUNK_BYTES, 1).toString('base64') }), /differs/);
  const gap = start(Buffer.alloc(FILE_UPLOAD_MAX_CHUNK_BYTES * 2));
  await store.command(gap);
  const results = await Promise.allSettled([FILE_UPLOAD_MAX_CHUNK_BYTES, 0].map(offset => store.command({ action: 'chunk', fileId: gap.fileId, offset,
    base64: Buffer.alloc(FILE_UPLOAD_MAX_CHUNK_BYTES).toString('base64') })));
  assert.equal(results[0]!.status, 'rejected', 'a chunk ahead of the stored length is a position error');
  assert.equal(results[1]!.status, 'fulfilled', 'the in-order chunk behind it still lands');
  assert.equal((await store.command(gap)).offset, FILE_UPLOAD_MAX_CHUNK_BYTES, 'start reports where to resume');
  assert.equal((await store.command({ action: 'finish', fileId: meta.fileId })).ready, true);
});

test('a finished upload resumes after restart and keeps its bytes until deleted', async t => {
  const { root, store } = await fixture(t);
  const bytes = Buffer.alloc(FILE_UPLOAD_MAX_CHUNK_BYTES + 5, 0x61), meta = start(bytes);
  await store.command(meta);
  await store.command({ action: 'chunk', fileId: meta.fileId, offset: 0, base64: bytes.subarray(0, FILE_UPLOAD_MAX_CHUNK_BYTES).toString('base64') });
  const restarted = new AttachmentStore(root, { previews: false });
  assert.equal((await restarted.command(meta)).offset, FILE_UPLOAD_MAX_CHUNK_BYTES);
  await assert.rejects(restarted.command({ ...meta, md5: '0'.repeat(32) }), /changed/);
  await restarted.command({ action: 'chunk', fileId: meta.fileId, offset: FILE_UPLOAD_MAX_CHUNK_BYTES, base64: bytes.subarray(FILE_UPLOAD_MAX_CHUNK_BYTES).toString('base64') });
  assert.equal((await restarted.command({ action: 'finish', fileId: meta.fileId })).ready, true);
  assert.deepEqual(await readFile(join(root, meta.fileId, 'content.pdf')), bytes);
  assert.equal((await stat(join(root, meta.fileId, 'content.pdf'))).mode & 0o777, 0o600);
  await assert.rejects(restarted.command({ action: 'cancel', fileId: meta.fileId }), /retained/);
  const { action: _a, ...metadata } = meta;
  assert.deepEqual(await restarted.metadata([meta.fileId]), [metadata], 'metadata carries no computer paths or bytes');
  assert.match(await restarted.context([meta.fileId]), /Report.pdf/);
});

test('checksum mismatch never publishes; cancel removes partial bytes', async t => {
  const { root, store } = await fixture(t), meta = start(Buffer.from('hello'));
  await store.command(meta);
  await store.command({ action: 'chunk', fileId: meta.fileId, offset: 0, base64: Buffer.from('wrong').toString('base64') });
  await assert.rejects(store.command({ action: 'finish', fileId: meta.fileId }), /differs from the original/);
  await assert.rejects(store.references([meta.fileId]), /Finish uploading/);
  await store.command({ action: 'cancel', fileId: meta.fileId });
  await assert.rejects(stat(join(root, meta.fileId)), { code: 'ENOENT' });
});

test('reads are bound to a retained request and return exact slices', async t => {
  const { store } = await fixture(t);
  const bytes = Buffer.alloc(ATTACHMENT_READ_CHUNK_BYTES + 100);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
  const { meta } = await upload(store, bytes);
  const request = uuidv7(), other = uuidv7();
  const read = (offset: number, length: number, requestId = request) => store.read({ attachmentId: meta.fileId, requestId, offset, length }, retained([request, other]));
  await assert.rejects(read(0, 10), /not part of that conversation/, 'unbound attachments are unreadable');
  await store.bind([meta.fileId], request);
  await assert.rejects(read(0, 10, other), /not part of that conversation/, 'another retained request cannot read it');
  await assert.rejects(store.read({ attachmentId: meta.fileId, requestId: request, offset: 0, length: 10 }, () => false), /not part/, 'a forgotten request cannot read it');
  const first = await read(0, ATTACHMENT_READ_CHUNK_BYTES);
  assert.equal(first.eof, false);
  assert.deepEqual(Buffer.from(first.base64, 'base64'), bytes.subarray(0, ATTACHMENT_READ_CHUNK_BYTES));
  const last = await read(ATTACHMENT_READ_CHUNK_BYTES, ATTACHMENT_READ_CHUNK_BYTES);
  assert.equal(last.eof, true);
  assert.deepEqual(Buffer.from(last.base64, 'base64'), bytes.subarray(ATTACHMENT_READ_CHUNK_BYTES));
  assert.equal(last.attachment.sha256, createHash('sha256').update(bytes).digest('hex'));
  await assert.rejects(read(bytes.length + 1, 1), /past the end/);
  await assert.rejects(read(0, ATTACHMENT_READ_CHUNK_BYTES + 1), /length/i, 'the shared schema bounds a read');
  const tail = await read(bytes.length, 5);
  assert.deepEqual(tail, { ...tail, base64: '', eof: true });
});

test('deletion removes bytes, keeps a tombstone and reports every bound request', async t => {
  const { root, store } = await fixture(t);
  const { meta } = await upload(store, Buffer.from('to be removed'));
  const a = uuidv7(), b = uuidv7();
  await store.bind([meta.fileId], a); await store.bind([meta.fileId], b); await store.bind([meta.fileId], a);
  await assert.rejects(store.delete({ attachmentId: meta.fileId, requestId: uuidv7() }, () => true), /not part/);
  const removed = await store.delete({ attachmentId: meta.fileId, requestId: a }, retained([a, b]));
  assert.deepEqual(removed.refs, [a, b]);
  assert.equal(removed.attachment.deleted, true);
  assert.deepEqual((await readdir(join(root, meta.fileId))).sort(), ['manifest.json']);
  await assert.rejects(store.read({ attachmentId: meta.fileId, requestId: b, offset: 0, length: 1 }, retained([a, b])), /deleted/);
  await assert.rejects(store.references([meta.fileId]), /deleted/);
  await assert.rejects(store.command(meta), /deleted/, 'the id cannot be reused for new bytes');
  assert.equal((await store.delete({ attachmentId: meta.fileId, requestId: a }, retained([a]))).attachment.deleted, true, 'repeat deletes are idempotent');
});

test('only abandoned uploads and unreferenced imports expire; bound content survives any age', async t => {
  let clock = 1_000_000;
  const { root, store } = await fixture(t, { now: () => clock, previews: false });
  const kept = await upload(store, Buffer.from('kept'));
  await store.bind([kept.meta.fileId], uuidv7());
  const orphan = await upload(store, Buffer.from('never sent'));
  const partial = start(Buffer.from('half'));
  await store.command(partial);
  const crashDir = join(root, randomUUID());
  await mkdir(crashDir); await writeFile(join(crashDir, 'upload.part'), '');
  await utimes(crashDir, new Date(clock), new Date(clock));
  clock += 25 * 60 * 60_000;
  await store.command(start(Buffer.from('new upload triggers a sweep')));
  assert.equal((await stat(join(root, kept.meta.fileId, 'manifest.json'))).isFile(), true, 'referenced content is never aged out');
  await assert.rejects(stat(join(root, orphan.meta.fileId)), { code: 'ENOENT' }, 'a finished but unreferenced upload expires');
  await assert.rejects(stat(join(root, partial.fileId)), { code: 'ENOENT' }, 'an unfinished upload expires');
  await assert.rejects(stat(crashDir), { code: 'ENOENT' }, 'a crash before the manifest is cleaned');
  clock += 400 * 24 * 60 * 60_000;
  await store.sweep();
  assert.deepEqual(await store.references([kept.meta.fileId]).then(list => list.map(item => item.id)), [kept.meta.fileId]);
});

test('cleanup waits for upload activity and uses its persisted last activity after restart', async t => {
  let clock = Date.now();
  const options = { now: () => clock, previews: false };
  const { root, store } = await fixture(t, options);
  const meta = start(Buffer.from('hello'));
  await store.command(meta);
  clock += 25 * 60 * 60_000;
  const chunk = store.command({ action: 'chunk', fileId: meta.fileId, offset: 0, base64: Buffer.from('he').toString('base64') });
  const sweep = store.sweep();
  assert.equal((await chunk).offset, 2);
  assert.deepEqual(await sweep, { abandoned: 0, caches: 0 });
  const restarted = new AttachmentStore(root, options);
  clock += 23 * 60 * 60_000;
  assert.deepEqual(await restarted.sweep(), { abandoned: 0, caches: 0 });
  clock += 2 * 60 * 60_000;
  assert.deepEqual(await restarted.sweep(), { abandoned: 1, caches: 0 });
  await assert.rejects(stat(join(root, meta.fileId)), { code: 'ENOENT' });
});

test('resuming an old upload refreshes it before the start-time sweep', async t => {
  let clock = Date.now();
  const { store } = await fixture(t, { now: () => clock, previews: false });
  const meta = start(Buffer.from('hello'));
  await store.command(meta);
  await store.command({ action: 'chunk', fileId: meta.fileId, offset: 0, base64: Buffer.from('he').toString('base64') });
  clock += 25 * 60 * 60_000;
  assert.equal((await store.command(meta)).offset, 2, 'resumption keeps already uploaded bytes');
  assert.deepEqual(await store.sweep(), { abandoned: 0, caches: 0 });
});

test('start recovers its own interrupted creation without waiting for expiry', async t => {
  const { root, store } = await fixture(t);
  const meta = start(Buffer.from('hello'));
  await mkdir(join(root, meta.fileId));
  await writeFile(join(root, meta.fileId, 'upload.part'), '');
  await writeFile(join(root, meta.fileId, 'manifest.tmp'), '{');
  assert.equal((await store.command(meta)).offset, 0);
});

test('cleanup removes redundant preview files while preserving retained content and unknown entries', async t => {
  let clock = Date.now();
  const { root, store } = await fixture(t, { now: () => clock, previews: false });
  const preview = { mediaType: 'image/jpeg' as const, width: 1, height: 1, dataBase64: 'aGVsbG8=' };
  const { meta } = await upload(store, Buffer.from('kept'), { ...start(Buffer.from('kept')), preview });
  await store.bind([meta.fileId], uuidv7());
  await writeFile(join(root, meta.fileId, 'preview.jpg'), 'scratch');
  const unknown = join(root, randomUUID());
  await mkdir(unknown); await writeFile(join(unknown, 'manifest.json'), '{');
  const unknownFile = join(root, randomUUID());
  await mkdir(unknownFile); await writeFile(join(unknownFile, 'keep.pdf'), 'do not touch');
  const outside = await mkdtemp(join(tmpdir(), 'lucidity-preserved-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(join(outside, 'upload.part'), 'do not touch');
  await symlink(outside, join(root, randomUUID()));
  clock += 25 * 60 * 60_000;
  assert.deepEqual(await store.sweep(), { abandoned: 0, caches: 1 });
  assert.deepEqual((await store.references([meta.fileId]))[0]!.preview, preview);
  assert.equal(await readFile(join(root, meta.fileId, 'content.pdf'), 'utf8'), 'kept');
  await assert.rejects(stat(join(root, meta.fileId, 'preview.jpg')), { code: 'ENOENT' });
  assert.equal(await readFile(join(unknown, 'manifest.json'), 'utf8'), '{');
  assert.equal(await readFile(join(unknownFile, 'keep.pdf'), 'utf8'), 'do not touch');
  assert.equal(await readFile(join(outside, 'upload.part'), 'utf8'), 'do not touch');
});

test('the pending quota counts declared sizes of unfinished uploads only', async t => {
  const { store } = await fixture(t);
  for (let n = 0; n < 10; n++) await store.command({ ...start(Buffer.from('x')), size: 100 * 1024 * 1024 });
  await assert.rejects(store.command({ ...start(Buffer.from('x')), size: 100 * 1024 * 1024 }), /uploads are in progress/);
  for (let n = 0; n < 3; n++) await upload(store, Buffer.from(`finished ${n}`));
});

test('imports copy a file from a configured root, refuse anything else and never move the source', async t => {
  const { root, store } = await fixture(t);
  const checkout = await mkdtemp(join(tmpdir(), 'lucidity-checkout-'));
  const outside = await mkdtemp(join(tmpdir(), 'lucidity-outside-'));
  t.after(() => Promise.all([rm(checkout, { recursive: true, force: true }), rm(outside, { recursive: true, force: true })]));
  const source = join(checkout, 'screens', 'Settings.png');
  await mkdir(join(checkout, 'screens'));
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  await writeFile(source, png);
  await writeFile(join(outside, 'secret.txt'), 'nope');
  await assert.rejects(store.import({ path: join(outside, 'secret.txt') }, [checkout]), /Copy this output/);
  await assert.rejects(store.import({ path: 'screens/Settings.png' }, [checkout]), /absolute/);
  await assert.rejects(store.import({ path: join(checkout, 'missing.png') }, [checkout]), /does not exist/);
  await assert.rejects(store.import({ path: join(checkout, 'screens') }, [checkout]), /regular file/);
  const attachment = await store.import({ path: source, caption: 'Settings after the change' }, [checkout]);
  assert.deepEqual(attachment, { id: attachment.id, name: 'Settings.png', mediaType: 'image/png', size: png.length,
    sha256: createHash('sha256').update(png).digest('hex'), origin: 'generated', caption: 'Settings after the change' });
  assert.deepEqual(await readFile(source), png, 'the source stays where it was');
  assert.deepEqual(await readFile(join(root, attachment.id, 'content.png')), png);
  const request = uuidv7();
  await store.bind([attachment.id], request);
  const slice = await store.read({ attachmentId: attachment.id, requestId: request, offset: 0, length: 4 }, retained([request]));
  assert.deepEqual(Buffer.from(slice.base64, 'base64'), png.subarray(0, 4));
  assert.equal((await readdir(root)).filter(name => name !== attachment.id).length, 0, 'failed imports leave nothing behind');
});

test('adopting a video keeps the clip readable under the video id after the cache expires it', async t => {
  const { root, store } = await fixture(t);
  const clips = await mkdtemp(join(tmpdir(), 'lucidity-videos-'));
  t.after(() => rm(clips, { recursive: true, force: true }));
  const bytes = Buffer.from('not really an mp4 but bytes are bytes');
  const id = randomUUID();
  await writeFile(join(clips, 'video.mp4'), bytes);
  const attachment = await store.adopt({ id, path: join(clips, 'video.mp4'), name: 'Bug.mp4', size: bytes.length });
  assert.deepEqual(attachment, { id, name: 'Bug.mp4', mediaType: 'video/mp4', size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), origin: 'upload' });
  assert.deepEqual(await store.adopt({ id, path: join(clips, 'video.mp4'), name: 'Bug.mp4', size: bytes.length }), attachment, 'adoption is idempotent');
  await rm(clips, { recursive: true, force: true });
  const request = uuidv7();
  await store.bind([id], request);
  const slice = await store.read({ attachmentId: id, requestId: request, offset: 0, length: bytes.length }, retained([request]));
  assert.deepEqual(Buffer.from(slice.base64, 'base64'), bytes);
  await assert.rejects(store.adopt({ id: randomUUID(), path: join(root, 'missing.mp4'), name: 'x.mp4', size: 1 }));
});

test('prepared images return vision bytes while documents are refused', async t => {
  const { store } = await fixture(t);
  const bytes = Buffer.from('prepared image bytes');
  const image = await upload(store, bytes, start(bytes, 'Screenshot.png', 'image/png'));
  assert.deepEqual(await store.images([image.meta.fileId]), [{ name: 'Screenshot.png', mediaType: 'image/png', dataBase64: bytes.toString('base64') }]);
  const document = await upload(store, bytes);
  await assert.rejects(store.images([document.meta.fileId]), /not a prepared image/);
  const pending = start(bytes, 'Later.png', 'image/png');
  await store.command(pending);
  await assert.rejects(store.images([pending.fileId]), /Finish uploading/);
  await assert.rejects(store.bind([pending.fileId], uuidv7()), /finished/);
});

test('client previews are kept verbatim and the computer makes one with ffmpeg when none is given', { skip: !ffmpeg && 'ffmpeg not installed' }, async t => {
  const { store } = await fixture(t, { previews: true });
  const checkout = await mkdtemp(join(tmpdir(), 'lucidity-checkout-'));
  t.after(() => rm(checkout, { recursive: true, force: true }));
  const source = join(checkout, 'wide.png');
  spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=640x200', '-frames:v', '1', source], { timeout: 20_000 });
  const generated = await store.import({ path: source }, [checkout]);
  assert.equal(generated.preview?.mediaType, 'image/jpeg');
  assert.equal(generated.preview?.width, 128);
  assert.equal(generated.preview?.height, 40);
  assert.equal((generated.preview?.dataBase64.length ?? 0) <= 16_384, true);
  const bytes = await readFile(source);
  const supplied = { mediaType: 'image/jpeg' as const, width: 10, height: 3, dataBase64: 'aGVsbG8=' };
  const { receipt } = await upload(store, bytes, { ...start(bytes, 'wide.png', 'image/png'), preview: supplied });
  assert.deepEqual(receipt.attachment?.preview, supplied);
  const pdf = await upload(store, Buffer.from('%PDF-1.4 nothing'), start(Buffer.from('%PDF-1.4 nothing')));
  assert.equal(pdf.receipt.attachment?.preview, undefined, 'no preview is a normal outcome');
});

test('upload ids, names, chunk bounds and read commands are validated by the shared schema', () => {
  const meta = start(Buffer.from('hello'));
  for (const bad of [{ ...meta, fileId: '../outside' }, { ...meta, name: '../outside' }, { ...meta, size: 101 * 1024 * 1024 }, { ...meta, md5: 'bad' },
    { action: 'chunk', fileId: meta.fileId, offset: 0, base64: 'A'.repeat(Math.ceil(FILE_UPLOAD_MAX_CHUNK_BYTES / 3) * 4 + 4) }])
    assert.equal(FileUploadCommandSchema.safeParse(bad).success, false);
});

test('a crash between publishing bytes and the ready record is repaired by the next start', async t => {
  const { root, store } = await fixture(t);
  const bytes = Buffer.from('published but not marked ready'), meta = start(bytes);
  await store.command(meta);
  await store.command({ action: 'chunk', fileId: meta.fileId, offset: 0, base64: bytes.toString('base64') });
  // Simulate the crash: bytes renamed into place, manifest still says ready: false, no upload.part left.
  const { rename } = await import('node:fs/promises');
  await rename(join(root, meta.fileId, 'upload.part'), join(root, meta.fileId, 'content.pdf'));
  const restarted = new AttachmentStore(root, { previews: false });
  const receipt = await restarted.command(meta);
  assert.equal(receipt.ready, true);
  assert.equal(receipt.offset, bytes.length);
  assert.equal(receipt.attachment?.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal((await restarted.command({ action: 'finish', fileId: meta.fileId })).ready, true);
});

test('references to requests the computer no longer knows do not retain content; known ones do', async t => {
  let clock = 5_000_000;
  const known = new Set<string>();
  const { root, store } = await fixture(t, { now: () => clock, previews: false, retained: (id: string) => known.has(id) });
  const kept = await upload(store, Buffer.from('kept'));
  const orphan = await upload(store, Buffer.from('bound to a ghost'));
  const keptBy = uuidv7(), ghost = uuidv7();
  known.add(keptBy);
  await store.bind([kept.meta.fileId], keptBy);
  await store.bind([orphan.meta.fileId], ghost);
  clock += 25 * 60 * 60_000;
  await store.sweep();
  assert.equal((await stat(join(root, kept.meta.fileId, 'manifest.json'))).isFile(), true);
  await assert.rejects(stat(join(root, orphan.meta.fileId)), { code: 'ENOENT' });
});

test('unbind releases a failed acceptance and reconcile restores accepted references', async t => {
  const { root, store } = await fixture(t);
  const { meta } = await upload(store, Buffer.from('reconciled'));
  const request = uuidv7();
  await store.bind([meta.fileId], request);
  await store.unbind([meta.fileId], request);
  await assert.rejects(store.read({ attachmentId: meta.fileId, requestId: request, offset: 0, length: 4 }, () => true), /not part/);
  await store.unbind([randomUUID()], request);
  await store.reconcile([{ requestId: request, ids: [meta.fileId, randomUUID()] }]);
  assert.equal(Buffer.from((await store.read({ attachmentId: meta.fileId, requestId: request, offset: 0, length: 10 }, () => true)).base64, 'base64').toString(), 'reconciled');
  await store.reconcile([{ requestId: request, ids: [meta.fileId] }]);
  assert.deepEqual(JSON.parse(await readFile(join(root, meta.fileId, 'manifest.json'), 'utf8')).refs, [request], 'reconcile is idempotent');
});

test('bind reports only what it added, so a failed admission cannot release an earlier binding', async t => {
  const { store } = await fixture(t);
  const { meta } = await upload(store, Buffer.from('shared'));
  const request = uuidv7();
  assert.deepEqual(await store.bind([meta.fileId], request), [meta.fileId]);
  assert.deepEqual(await store.bind([meta.fileId], request), [], 'already bound');
  await store.unbind([], request);
  assert.equal((await store.read({ attachmentId: meta.fileId, requestId: request, offset: 0, length: 6 }, () => true)).eof, true, 'the first binding survives');
});
