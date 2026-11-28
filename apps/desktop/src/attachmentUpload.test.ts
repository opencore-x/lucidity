import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { FILE_UPLOAD_MAX_CHUNK_BYTES, type FileUploadReceipt } from '@lucidity/shared';
import { uploadAttachment } from './attachmentUpload.js';

test('negotiates large bounded batches and drains every outstanding chunk before retry', async () => {
  const chunk = FILE_UPLOAD_MAX_CHUNK_BYTES;
  const metadata = {
    fileId: randomUUID(),
    name: 'document.pdf',
    mediaType: 'application/pdf',
    size: chunk * 5 + 1,
    md5: 'a'.repeat(32),
  };
  const pending: {
    offset: number;
    resolve(value: FileUploadReceipt): void;
    reject(error: Error): void;
  }[] = [];
  let started = false,
    finished = false,
    settled = false;
  const uploading = uploadAttachment(metadata, {
    assertActive() {},
    read: (_offset, length) => Buffer.alloc(length),
    request: async (command) => {
      if (command.action === 'start') {
        started = true;
        return {
          fileId: metadata.fileId,
          offset: 0,
          ready: false,
          chunkBytes: chunk,
          inFlight: 16,
        };
      }
      if (command.action === 'chunk') {
        assert.equal(Buffer.from(command.base64, 'base64').length, chunk);
        return new Promise<FileUploadReceipt>((resolve, reject) =>
          pending.push({ offset: command.offset, resolve, reject })
        );
      }
      finished = true;
      throw Error('Must not finish after a failed batch.');
    },
  });
  const failed = assert.rejects(uploading, /disconnected/).then(() => {
    settled = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(started);
  assert.deepEqual(
    pending.map((item) => item.offset),
    [0, chunk, chunk * 2, chunk * 3]
  );
  pending[0]!.reject(Error('disconnected'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false, 'late receipts must drain before a new start can resume safely');
  for (const item of pending.slice(1))
    item.resolve({ fileId: metadata.fileId, offset: item.offset + chunk, ready: false });
  await failed;
  assert.equal(finished, false);
  assert.equal(pending.length, 4);
});
