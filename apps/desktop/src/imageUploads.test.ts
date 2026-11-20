import test from 'node:test';
import assert from 'node:assert/strict';
import { ImageUploads } from './imageUploads';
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
