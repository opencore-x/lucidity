import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { FILE_UPLOAD_MAX_CHUNK_BYTES, type FileUploadReceipt } from '@lucidity/shared';
import { AttachmentConnectionError, uploadAttachment } from './attachmentUpload.js';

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

test('image recovery drains a failed pipeline and resumes one chunk at a time', async () => {
  const chunk = 16;
  const metadata = {
    fileId: randomUUID(), name: 'photo.png', mediaType: 'image/png',
    size: chunk * 6, md5: 'a'.repeat(32),
  };
  const initialOffsets: number[] = [], resumedOffsets: number[] = [];
  let starts = 0, offset = 0, inFlight = 0, maxInFlight = 0;
  let loseReceipt!: () => void;
  const uploading = uploadAttachment(metadata, {
    recovery: { interrupted: false },
    assertActive() {},
    read: (_offset, length) => Buffer.alloc(length),
    request: async command => {
      if (command.action === 'start') {
        starts++;
        return { fileId: metadata.fileId, offset, ready: false, chunkBytes: chunk, inFlight: 4 };
      }
      if (command.action === 'chunk') {
        if (starts === 1) {
          initialOffsets.push(command.offset);
          if (command.offset !== 0) throw Error('File upload position changed.');
          offset += chunk;
          return new Promise<FileUploadReceipt>((_resolve, reject) => {
            loseReceipt = () => reject(new AttachmentConnectionError(undefined, true));
          });
        }
        resumedOffsets.push(command.offset);
        maxInFlight = Math.max(maxInFlight, ++inFlight);
        await new Promise(resolve => setImmediate(resolve));
        inFlight--;
        assert.equal(command.offset, offset);
        offset += chunk;
      } else assert.equal(command.action, 'finish');
      return { fileId: metadata.fileId, offset, ready: command.action === 'finish' };
    },
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(initialOffsets, [0, chunk, chunk * 2, chunk * 3]);
  assert.equal(starts, 1, 'wait for the outstanding request even after a later chunk reports a gap');
  loseReceipt();
  await uploading;
  assert.equal(starts, 2);
  assert.equal(maxInFlight, 1);
  assert.deepEqual(resumedOffsets, [chunk, chunk * 2, chunk * 3, chunk * 4, chunk * 5]);
});

test('image recovery accepts a stored offset advanced by late chunks', async () => {
  const fileId = randomUUID();
  const commands: string[] = [];
  await uploadAttachment({ fileId, name: 'photo.png', mediaType: 'image/png', size: 48, md5: 'a'.repeat(32) }, {
    recovery: { interrupted: true },
    assertActive() {},
    read: (_offset, length) => Buffer.alloc(length),
    request: async command => {
      if (command.action === 'start') {
        commands.push('start');
        return { fileId, offset: 0, ready: false, chunkBytes: 16, inFlight: 4 };
      }
      if (command.action === 'chunk') {
        commands.push(`chunk at ${command.offset}`);
        return { fileId, offset: command.offset === 0 ? 32 : 48, ready: false };
      }
      commands.push(command.action);
      return { fileId, offset: 48, ready: true };
    },
  });
  assert.deepEqual(commands, ['start', 'chunk at 0', 'chunk at 32', 'finish']);
});
