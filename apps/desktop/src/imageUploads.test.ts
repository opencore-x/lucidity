import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AttachmentStore } from '../../daemon/src/attachments/store.js';
import { ImageUploads } from './imageUploads';
import { AttachmentConnectionError } from './attachmentUpload';
import { FILE_UPLOAD_CHUNK_BYTES, type FileUploadCommand } from '@lucidity/shared';

const image = { name: 'Screenshot.png', mediaType: 'image/png' as const, dataBase64: Buffer.alloc(FILE_UPLOAD_CHUNK_BYTES + 7, 7).toString('base64') };
test('image preparation sends chunks once, then returns references only for the complete unchanged set', async () => {
  const calls: FileUploadCommand[] = []; let offset = 0;
  const uploads = new ImageUploads(() => 'account:computer', async command => {
    calls.push(command);
    if (command.action === 'chunk') offset += Buffer.from(command.base64, 'base64').length;
    return { fileId: command.fileId, offset, ready: command.action === 'finish' };
  });
  assert.equal(uploads.ready([image]), undefined);
  await Promise.all([uploads.prepare([image]), uploads.prepare([image])]);
  assert.deepEqual(calls.map(call => call.action), ['start', 'chunk', 'chunk', 'finish']);
  assert.deepEqual(uploads.ready([image]), [calls[0].fileId]);
  assert.equal(uploads.ready([image, { ...image, name: 'Another.png' }]), undefined);
  assert.equal(uploads.ready([{ ...image, dataBase64: 'bmV3' }]), undefined);
});

test('late upload receipts cannot cross accounts or computers, and failed preparation can be retried', async () => {
  let scope = 'first', complete!: () => void;
  const uploads = new ImageUploads(() => scope, command => new Promise(resolve => {
    complete = () => resolve({ fileId: command.fileId, offset: 0, ready: false });
  }));
  const uploading = uploads.prepare([image]);
  scope = 'second'; complete();
  await assert.rejects(uploading, /changed/);
  assert.equal(uploads.ready([image]), undefined);
  let attempts = 0;
  const retry = new ImageUploads(() => 'same', async command => {
    if (++attempts === 1) throw new Error('Disconnected');
    return { fileId: command.fileId, offset: Buffer.from(image.dataBase64, 'base64').length, ready: true };
  });
  await assert.rejects(retry.prepare([image]), /Disconnected/);
  await retry.prepare([image]);
  assert.equal(retry.ready([image])?.length, 1);
});

for (const lostReceipt of ['chunk', 'finish'] as const) {
  test(`a new prepare resumes after a long outage when the ${lostReceipt} receipt was lost`, async t => {
    const root = await mkdtemp(join(tmpdir(), 'desktop-image-outage-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const store = new AttachmentStore(root, { previews: false });
    const bytes = Buffer.alloc(FILE_UPLOAD_CHUNK_BYTES * 3 + 7, 7);
    const photo = { ...image, dataBase64: bytes.toString('base64') };
    const calls: FileUploadCommand[] = [];
    let offline = false;
    let interrupted = false;
    let inFlight = 0, maxInFlight = 0;
    const uploads = new ImageUploads(() => 'account:computer', async command => {
      calls.push(command);
      if (offline) throw new AttachmentConnectionError();
      const resumedChunk = interrupted && command.action === 'chunk';
      if (resumedChunk) maxInFlight = Math.max(maxInFlight, ++inFlight);
      const receipt = await store.command(command);
      if (resumedChunk) inFlight--;
      if (command.action === lostReceipt && !interrupted) {
        interrupted = offline = true;
        throw new AttachmentConnectionError(undefined, lostReceipt === 'finish');
      }
      return { ...receipt, chunkBytes: FILE_UPLOAD_CHUNK_BYTES, inFlight: interrupted ? 4 : 1 };
    });

    await assert.rejects(uploads.prepare([photo]), AttachmentConnectionError);
    assert.equal(uploads.ready([photo]), undefined);
    assert.equal(calls.filter(call => call.action === 'start').length, 3);
    const fileId = calls[0]!.fileId;
    const beforeResume = calls.length;

    t.mock.timers.tick(3 * 60 * 60_000);
    offline = false;
    await Promise.all([uploads.prepare([photo]), uploads.prepare([photo])]);
    const resumed = calls.slice(beforeResume);
    assert.deepEqual(resumed.map(call => call.action),
      lostReceipt === 'chunk' ? ['start', 'chunk', 'chunk', 'chunk', 'finish'] : ['start']);
    assert.deepEqual(resumed.filter(call => call.action === 'chunk').map(call => call.offset),
      lostReceipt === 'chunk' ? [1, 2, 3].map(i => i * FILE_UPLOAD_CHUNK_BYTES) : []);
    assert.equal(maxInFlight, lostReceipt === 'chunk' ? 1 : 0);
    assert.ok(calls.every(call => call.fileId === fileId));
    assert.deepEqual(uploads.ready([photo]), [fileId]);
    assert.deepEqual(await readFile(join(root, fileId, 'content.png')), bytes);
  });
}

test('changing account or computer discards the old scope even when switching back', async () => {
  let scope: string | undefined = 'account:computer';
  const starts: string[] = [];
  const uploads = new ImageUploads(() => scope, async command => {
    assert.equal(command.action, 'start');
    starts.push(command.fileId);
    return { fileId: command.fileId, offset: Buffer.from(image.dataBase64, 'base64').length, ready: true };
  });
  await uploads.prepare([image]);
  scope = 'account:other-computer';
  await uploads.prepare([image]);
  scope = 'other-account:computer';
  await uploads.prepare([image]);
  scope = 'account:computer';
  assert.equal(uploads.ready([image]), undefined);
  await uploads.prepare([image]);
  assert.equal(new Set(starts).size, 4);
});
