import test from 'node:test';
import assert from 'node:assert/strict';
import { FILE_MAX_BYTES, FILE_UPLOAD_MAX_BYTES } from '@lucidity/shared';
import { pendingComposerFile, isComposerImage, uploadComposerFile } from '../renderer/composerFiles';

test('pending documents retain PDF, binary and UTF-8 bytes without a filesystem path', async () => {
  for (const [name, type, bytes] of [
    ['Report.pdf', 'application/pdf', new Uint8Array([37, 80, 68, 70, 0, 255])],
    ['source.ts', '', new TextEncoder().encode('const greeting = "नमस्ते";')],
    ['archive.zip', 'application/zip', new Uint8Array([80, 75, 0, 255])],
  ] as const) {
    const file = new File([bytes], name, { type });
    assert.equal(isComposerImage(file), false);
    const pending = pendingComposerFile(file);
    assert.deepEqual(new Uint8Array(await pending.file.arrayBuffer()), bytes);
    assert.ok(!('dataBase64' in pending));
    assert.equal(pending.mediaType, type || 'application/octet-stream');
    assert.equal(pending.name, name);
  }
});

test('invalid or oversized attachments fail before entering the draft', () => {
  assert.throws(() => pendingComposerFile(new File([], 'empty.pdf')), /empty/);
  assert.throws(() => pendingComposerFile(new File(['x'], '../escape.txt')), /filename/);
  assert.throws(() => pendingComposerFile({ name: 'large.pdf', size: FILE_UPLOAD_MAX_BYTES + 1 } as File), /100 MB/);
  assert.equal(isComposerImage(new File(['x'], 'photo.png', { type: 'image/png' })), true);
});

test('pending files through 100 MB are kept without reading them into the message', () => {
  for (const size of [1, FILE_MAX_BYTES + 1, FILE_UPLOAD_MAX_BYTES]) {
    const file = { name: 'All Model PCB & Meter Detail.ppt', type: 'application/vnd.ms-powerpoint', size,
      arrayBuffer: () => assert.fail('Large files must not be read whole into an inline message') } as unknown as File;
    assert.equal(pendingComposerFile(file).file, file);
  }
});

test('Send can retry a failed file with the same staged ID and no repeated byte staging', async () => {
  const pending = pendingComposerFile(new File(['{}'], 'skills-lock.json', { type: 'application/json' }));
  const fileId = crypto.randomUUID();
  const document = {
    fileId, name: pending.name, mediaType: pending.mediaType, size: pending.file.size,
    md5: 'a'.repeat(32), identity: 'account/computer',
  };
  const actions: string[] = [];
  let fail = true;
  const stage = async (command: import('./documentTypes.js').DocumentStageCommand) => {
    actions.push(command.action);
    if (command.action !== 'start') assert.equal(command.fileId, fileId);
    if (command.action === 'finish' && fail) throw new Error('Connection dropped during the upload.');
    return { fileId, ...(command.action === 'finish' ? { document } : {}) };
  };
  await assert.rejects(uploadComposerFile(pending.file, stage, pending.staged), /Connection dropped/);
  fail = false;
  assert.deepEqual(await uploadComposerFile(pending.file, stage, pending.staged), document);
  assert.deepEqual(actions, ['start', 'chunk', 'finish', 'finish']);
});
