import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FILE_UPLOAD_MAX_CHUNK_BYTES, type FileUploadCommand } from '@lucidity/shared';
import { AttachmentStore } from '../../daemon/src/attachments/store.js';
import { AttachmentConnectionError } from './attachmentUpload.js';
import { DocumentUploads } from './documentUploads.js';
import { prepareComposerFile, uploadComposerFile, isUploadedDocument } from '../renderer/composerFiles.js';

test('an 11 MB PowerPoint resumes lost chunk and finish receipts and sends only a verified reference', async t => {
  const root = await mkdtemp(join(tmpdir(), 'desktop-documents-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new AttachmentStore(root, { previews: false }), commands: FileUploadCommand[] = [];
  let identity = 'account/computer', lostChunk = false, lostFinish = false;
  const uploads = new DocumentUploads(() => identity, async command => {
    commands.push(command);
    const receipt = await store.command(command);
    if (command.action === 'chunk' && !lostChunk) { lostChunk = true; throw new AttachmentConnectionError(); }
    if (command.action === 'finish' && !lostFinish) { lostFinish = true; throw new AttachmentConnectionError(); }
    return receipt;
  });
  const bytes = Buffer.alloc(11 * 1024 * 1024, 0x61);
  const file = new File([bytes], 'All Model PCB & Meter Detail.ppt', { type: 'application/vnd.ms-powerpoint' });
  const prepared = await prepareComposerFile(file, file => uploadComposerFile(file, command => uploads.stage(command)));
  assert.ok(isUploadedDocument(prepared));
  assert.ok(JSON.stringify(prepared).length < 1000);
  assert.deepEqual(await readFile(join(root, prepared.fileId, 'content.ppt')), bytes);
  assert.equal(commands.filter(command => command.action === 'start').length, 3);
  const chunks = commands.filter(command => command.action === 'chunk');
  assert.equal(chunks.length, Math.ceil(bytes.length / FILE_UPLOAD_MAX_CHUNK_BYTES), 'acknowledged bytes are not uploaded again');
  assert.ok(chunks.every(chunk => Buffer.from(chunk.base64, 'base64').length <= FILE_UPLOAD_MAX_CHUNK_BYTES));
  await uploads.verify([prepared]);
  const before = commands.length;
  identity = 'other-account/computer';
  await assert.rejects(uploads.verify([prepared]), /different computer or account/);
  assert.equal(commands.length, before, 'old references never reach the new account');
});

test('staging rejects incomplete files, changed offsets and mismatched receipts', async () => {
  const uploads = new DocumentUploads(() => 'owner', async command => ({ fileId: crypto.randomUUID(), offset: 3, ready: true }));
  const { fileId } = await uploads.stage({ action: 'start', name: 'test.ppt', mediaType: 'application/octet-stream', size: 3 });
  await assert.rejects(uploads.stage({ action: 'finish', fileId }), /incomplete/);
  await assert.rejects(uploads.stage({ action: 'chunk', fileId, offset: 1, base64: 'YWJj' }), /changed/);
  await uploads.stage({ action: 'chunk', fileId, offset: 0, base64: 'YWJj' });
  await assert.rejects(uploads.stage({ action: 'finish', fileId }), /Invalid file upload receipt/);
  await uploads.stage({ action: 'cancel', fileId });
  await assert.rejects(uploads.stage({ action: 'finish', fileId }), /Attach it again/);
});

test('a connection change during upload stops before another chunk or exposing a reference', async () => {
  let identity = 'owner-a', calls = 0;
  const uploads = new DocumentUploads(() => identity, async command => {
    calls++; identity = 'owner-b'; return { fileId: command.fileId, offset: 0, ready: false };
  });
  const { fileId } = await uploads.stage({ action: 'start', name: 'test.ppt', mediaType: 'application/octet-stream', size: 3 });
  await uploads.stage({ action: 'chunk', fileId, offset: 0, base64: 'YWJj' });
  await assert.rejects(uploads.stage({ action: 'finish', fileId }), /account changed/);
  assert.equal(calls, 1);
});
