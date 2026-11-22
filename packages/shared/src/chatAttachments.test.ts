import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ATTACHMENT_MAX_BYTES, FILE_UPLOAD_MAX_BYTES, VIDEO_MAX_BYTES,
  ATTACHMENT_READ_CHUNK_BYTES, AttachmentReadCommandSchema, ChatAttachmentSchema, attachmentFromToolResult,
  FileUploadCommandSchema, FileUploadReceiptSchema, FILE_UPLOAD_MAX_CHUNK_BYTES, FILE_UPLOAD_CHUNK_BYTES,
  HarnessRequestSchema, HarnessResponseSchema, HarnessStreamEventSchema, WorkspaceRunSchema, withAttachment,
} from './index.js';

const attachment = { id: '0192f3a0-0000-7000-8000-000000000001', name: 'screen.png', mediaType: 'image/png',
  size: 7, sha256: 'a'.repeat(64), origin: 'generated' as const };
const requestId = '0192f3a0-0000-7000-8000-00000000abcd';

test('attachment references carry no computer paths and bound optional fields', () => {
  assert.equal(ChatAttachmentSchema.safeParse(attachment).success, true);
  assert.equal(ChatAttachmentSchema.safeParse({ ...attachment, name: 'Artifacts/screen.png' }).success, false, 'slashes are paths');
  assert.equal(ChatAttachmentSchema.safeParse({ ...attachment, sha256: 'xyz' }).success, false);
  assert.equal(ChatAttachmentSchema.safeParse({ ...attachment, origin: 'cloud' }).success, false);
  assert.equal(ChatAttachmentSchema.safeParse({ ...attachment, deleted: false }).success, false, 'tombstones are only ever true');
  const preview = { mediaType: 'image/jpeg', width: 128, height: 72, dataBase64: 'aGVsbG8=' };
  assert.equal(ChatAttachmentSchema.safeParse({ ...attachment, preview }).success, true);
  assert.equal(ChatAttachmentSchema.safeParse({ ...attachment, preview: { ...preview, width: 129 } }).success, false, 'previews stay small');
  assert.equal(ChatAttachmentSchema.safeParse({ ...attachment, preview: { ...preview, dataBase64: 'a'.repeat(20_000) } }).success, false);
});

test('tool receipts are recognised in every shape an executor sees, and nothing else is', () => {
  const receipt = { type: 'lucidity.attachment', attachment };
  assert.deepEqual(attachmentFromToolResult(JSON.stringify(receipt)), attachment);
  assert.deepEqual(attachmentFromToolResult(receipt), attachment);
  assert.deepEqual(attachmentFromToolResult([{ type: 'text', text: 'Saved.' }, { type: 'text', text: JSON.stringify(receipt) }]), attachment);
  assert.equal(attachmentFromToolResult(JSON.stringify({ type: 'lucidity.artifact', artifact: attachment })), undefined, 'old receipts are not attachments');
  assert.equal(attachmentFromToolResult('not json'), undefined);
  assert.equal(attachmentFromToolResult([{ type: 'image', data: 'x' }]), undefined);
  assert.equal(attachmentFromToolResult(JSON.stringify({ type: 'lucidity.attachment', attachment: { ...attachment, name: '../x' } })), undefined);
  assert.deepEqual(withAttachment([attachment], { ...attachment, caption: 'new' }), [{ ...attachment, caption: 'new' }], 'same id replaces');
});

test('upload receipts advertise pipelining and accept larger chunks than the legacy size', () => {
  assert.equal(FILE_UPLOAD_MAX_CHUNK_BYTES > FILE_UPLOAD_CHUNK_BYTES, true);
  const chunk = (bytes: number) => ({ action: 'chunk', fileId: attachment.id, offset: 0, base64: 'A'.repeat(Math.ceil(bytes / 3) * 4) });
  assert.equal(FileUploadCommandSchema.safeParse(chunk(FILE_UPLOAD_MAX_CHUNK_BYTES)).success, true);
  assert.equal(FileUploadCommandSchema.safeParse(chunk(FILE_UPLOAD_MAX_CHUNK_BYTES + 3)).success, false);
  const start = { action: 'start', fileId: attachment.id, name: 'a.pdf', mediaType: 'application/pdf', size: 10, md5: '0'.repeat(32),
    caption: 'Quarterly', preview: { mediaType: 'image/jpeg', width: 10, height: 10, dataBase64: 'aGVsbG8=' } };
  assert.equal(FileUploadCommandSchema.safeParse(start).success, true);
  assert.equal(FileUploadReceiptSchema.safeParse({ fileId: attachment.id, offset: 0, ready: false, chunkBytes: FILE_UPLOAD_MAX_CHUNK_BYTES, inFlight: 4 }).success, true);
  assert.equal(FileUploadReceiptSchema.safeParse({ fileId: attachment.id, offset: 7, ready: true, attachment }).success, true);
  assert.equal(FileUploadReceiptSchema.safeParse({ fileId: attachment.id, offset: 0, ready: false, inFlight: 0 }).success, false);
});

test('reads and deletes are bound to a retained request and sized for one slice', () => {
  const read = { attachmentId: attachment.id, requestId, offset: 0, length: ATTACHMENT_READ_CHUNK_BYTES };
  assert.equal(AttachmentReadCommandSchema.safeParse(read).success, true);
  assert.equal(AttachmentReadCommandSchema.safeParse({ ...read, length: ATTACHMENT_READ_CHUNK_BYTES + 1 }).success, false);
  assert.equal(AttachmentReadCommandSchema.safeParse({ ...read, requestId: undefined }).success, false, 'no unrestricted lookup');
  assert.equal(HarnessRequestSchema.safeParse({ id: requestId, kind: 'attachment-read', command: read }).success, true);
  assert.equal(HarnessRequestSchema.safeParse({ id: requestId, kind: 'attachment-delete', command: { attachmentId: attachment.id, requestId } }).success, true);
  assert.equal(HarnessResponseSchema.safeParse({ kind: 'attachment-read', requestId, result: { attachment, offset: 0, base64: 'aGVsbG8=', eof: true } }).success, true);
  assert.equal(HarnessResponseSchema.safeParse({ kind: 'attachment-delete', requestId, attachment: { ...attachment, deleted: true } }).success, true);
});

test('references travel in accepted frames, attachment frames, Code history and Ask requests', () => {
  assert.equal(HarnessStreamEventSchema.safeParse({ type: 'accepted', requestId, scope: { kind: 'code' }, attachments: [attachment] }).success, true);
  assert.equal(HarnessStreamEventSchema.safeParse({ type: 'attachment', requestId, attachment }).success, true);
  assert.equal(WorkspaceRunSchema.safeParse({ requestId, prompt: 'Look', attachments: [attachment], frames: [], terminated: true }).success, true);
  assert.equal(HarnessRequestSchema.safeParse({ id: requestId, kind: 'ask', prompt: 'What is this?', uploadedImages: [attachment.id] }).success, true);
  assert.equal(HarnessRequestSchema.safeParse({ id: requestId, kind: 'ask', prompt: 'x', uploadedImages: Array(7).fill(attachment.id) }).success, false);
});

test('replayed live references cannot undo a tombstone or reorder other attachments', () => {
  const second = { ...attachment, id: '0192f3a0-0000-7000-8000-000000000002' };
  const deleted = { ...attachment, deleted: true as const };
  assert.deepEqual(withAttachment([deleted, second], attachment), [deleted, second]);
  assert.deepEqual(withAttachment([attachment, second], deleted), [deleted, second]);
});

test('the attachment size cap covers every upload and every video clip', () => {
  assert.equal(ATTACHMENT_MAX_BYTES >= FILE_UPLOAD_MAX_BYTES, true);
  assert.equal(ATTACHMENT_MAX_BYTES >= VIDEO_MAX_BYTES, true);
  assert.equal(ChatAttachmentSchema.safeParse({ ...attachment, mediaType: 'video/mp4', size: VIDEO_MAX_BYTES }).success, true);
  assert.equal(AttachmentReadCommandSchema.safeParse({ attachmentId: attachment.id, requestId, offset: VIDEO_MAX_BYTES, length: 1 }).success, true);
});

test('Ask and steer requests reference documents and clips by id, and sessions bind the loopback', () => {
  assert.equal(HarnessRequestSchema.safeParse({ id: requestId, kind: 'ask', prompt: 'Read this', uploadedFiles: [attachment.id], videos: [attachment.id] }).success, true);
  assert.equal(HarnessRequestSchema.safeParse({ id: requestId, kind: 'ask', prompt: 'x', videos: Array(4).fill(attachment.id) }).success, false);
  assert.equal(HarnessRequestSchema.safeParse({ id: requestId, kind: 'steer', targetId: requestId, prompt: 'Use this', uploadedImages: [attachment.id], uploadedFiles: [attachment.id] }).success, true);
  assert.equal(HarnessRequestSchema.safeParse({ id: requestId, kind: 'steer', targetId: requestId, prompt: 'x', videos: [attachment.id] }).success, true, 'unknown keys are ignored, videos are not steerable');
  assert.equal(HarnessRequestSchema.safeParse({ id: requestId, kind: 'attachment-session' }).success, true);
  assert.equal(HarnessResponseSchema.safeParse({ kind: 'attachment-session', requestId, token: 'a'.repeat(64), expiresAt: new Date().toISOString() }).success, true);
  assert.equal(HarnessResponseSchema.safeParse({ kind: 'attachment-session', requestId, token: 'short', expiresAt: new Date().toISOString() }).success, false);
  assert.equal(WorkspaceRunSchema.safeParse({ requestId, prompt: 'Look', frames: [], terminated: true,
    steering: [{ id: 's', prompt: 'Also this', attachments: [attachment] }] }).success, true);
});
