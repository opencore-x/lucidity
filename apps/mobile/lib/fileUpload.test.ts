import test from 'node:test';
import assert from 'node:assert/strict';
import { FILE_UPLOAD_CHUNK_BYTES, type FileUploadCommand } from '@lucidity/shared';
import { transferFiles } from './fileUpload';
const file = { fileId: '01900000-0000-7000-8000-000000000088', name: 'Report.pdf', mediaType: 'application/pdf',
  uri: 'file:///report.pdf', computerId: 'mac', size: FILE_UPLOAD_CHUNK_BYTES + 13, md5: 'a'.repeat(32) };

test('retries resume at the computer offset with bounded reads, including a lost final receipt', async () => {
  let offset = 10, ready = false, loseFinish = true;
  const reads: number[][] = [];
  const io = {
    assertActive() {}, validate: async () => {}, progress() {},
    read: async (_file: typeof file, position: number, length: number) => {
      reads.push([position, length]); return Buffer.alloc(length).toString('base64');
    },
    request: async (command: FileUploadCommand) => {
      if (command.action === 'chunk') offset += Buffer.from(command.base64, 'base64').length;
      if (command.action === 'finish') {
        ready = true;
        if (loseFinish) { loseFinish = false; throw new Error('connection lost'); }
      }
      return { fileId: file.fileId, offset, ready };
    },
  };
  await assert.rejects(transferFiles([file], io), /connection lost/);
  assert.deepEqual(reads, [[10, FILE_UPLOAD_CHUNK_BYTES], [10 + FILE_UPLOAD_CHUNK_BYTES, 3]]);
  reads.length = 0;
  await transferFiles([file], io);
  assert.deepEqual(reads, [], 'a completed file must not be sent again');
});

test('cancel after a chunk acknowledgement stops further reads and preserves resumability', async () => {
  let cancelled = false, offset = 0, chunks = 0;
  const io = { assertActive() { if (cancelled) throw new Error('cancelled'); },
    validate: async () => {}, progress() {},
    read: async (_file: typeof file, _offset: number, length: number) => Buffer.alloc(length).toString('base64'),
    request: async (c: FileUploadCommand) => {
      if (c.action === 'chunk') { chunks++; offset += Buffer.from(c.base64, 'base64').length; cancelled = true; }
      return { fileId: file.fileId, offset, ready: false };
    } };
  await assert.rejects(transferFiles([file], io), /cancelled/);
  assert.equal(chunks, 1); assert.equal(offset, FILE_UPLOAD_CHUNK_BYTES);
});

test('all sources are checked before transfer and invalid receipts never authorize a send', async () => {
  const io = { assertActive() {}, validate: async () => {}, progress() {},
    read: async (_file: typeof file, _offset: number, length: number) => Buffer.alloc(length).toString('base64'),
    request: async () => ({ fileId: file.fileId, offset: 0, ready: false }) };
  let requests = 0;
  await assert.rejects(transferFiles([file, { ...file, name: 'missing' }], { ...io,
    validate: async f => { if (f.name === 'missing') throw new Error('missing source'); },
    request: async () => { requests++; return { fileId: file.fileId, offset: 0, ready: false }; },
  }), /missing source/);
  assert.equal(requests, 0);
  for (const receipt of [
    { fileId: '01900000-0000-7000-8000-000000000099', offset: 0, ready: false },
    { fileId: file.fileId, offset: -1, ready: false },
    { fileId: file.fileId, offset: 1, ready: true },
    { fileId: file.fileId, offset: file.size + 1, ready: false },
  ]) await assert.rejects(transferFiles([file], { ...io, request: async () => receipt }));
  await assert.rejects(transferFiles([file], io), /position changed/);
  await assert.rejects(transferFiles([file], { ...io, read: async () => 'YQ==' }), /local file changed/);
});
