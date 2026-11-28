import test from 'node:test';
import assert from 'node:assert/strict';
import { FILE_MAX_BYTES, FILE_UPLOAD_MAX_BYTES } from '@lucidity/shared';
import { prepareComposerFile, isComposerImage, isUploadedDocument } from '../renderer/composerFiles';

test('documents preserve PDF, binary and UTF-8 bytes without trusting a filesystem path', async () => {
  for (const [name, type, bytes] of [
    ['Report.pdf', 'application/pdf', new Uint8Array([37, 80, 68, 70, 0, 255])],
    ['source.ts', '', new TextEncoder().encode('const greeting = "नमस्ते";')],
    ['archive.zip', 'application/zip', new Uint8Array([80, 75, 0, 255])],
  ] as const) {
    const file = new File([bytes], name, { type });
    assert.equal(isComposerImage(file), false);
    const prepared = await prepareComposerFile(file, async selected => {
      assert.deepEqual(new Uint8Array(await selected.arrayBuffer()), bytes);
      return { fileId: crypto.randomUUID(), name: selected.name, mediaType: selected.type || 'application/octet-stream', size: selected.size, md5: 'a'.repeat(32), identity: 'account/computer' };
    });
    assert.ok(isUploadedDocument(prepared));
    assert.ok(!('dataBase64' in prepared));
    assert.equal(prepared.mediaType, type || 'application/octet-stream');
    assert.equal(prepared.name, name);
  }
});

test('invalid or oversized attachments fail before entering the draft', async () => {
  await assert.rejects(prepareComposerFile(new File([], 'empty.pdf')), /empty/);
  await assert.rejects(prepareComposerFile(new File(['x'], '../escape.txt')), /filename/);
  await assert.rejects(prepareComposerFile({ name: 'large.pdf', size: FILE_UPLOAD_MAX_BYTES + 1 } as File), /100 MB/);
  await assert.rejects(prepareComposerFile({ name: 'large.pdf', size: FILE_MAX_BYTES + 1 } as File), /Connect to your computer/);
  assert.equal(isComposerImage(new File(['x'], 'photo.png', { type: 'image/png' })), true);
});

test('documents of every size through exactly 100 MB use prepared references', async () => {
  for (const size of [1, FILE_MAX_BYTES + 1, FILE_UPLOAD_MAX_BYTES]) {
    const file = { name: 'All Model PCB & Meter Detail.ppt', type: 'application/vnd.ms-powerpoint', size,
      arrayBuffer: () => assert.fail('Large files must not be read whole into an inline message') } as unknown as File;
    const document = { fileId: crypto.randomUUID(), name: file.name, mediaType: file.type, size, md5: 'a'.repeat(32), identity: 'account/computer' };
    const prepared = await prepareComposerFile(file, async selected => { assert.equal(selected, file); return document; });
    assert.ok(isUploadedDocument(prepared));
    assert.equal(prepared.fileId, document.fileId);
    assert.ok(!('dataBase64' in prepared));
  }
});
