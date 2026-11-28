import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { ATTACHMENT_READ_CHUNK_BYTES, type AttachmentReadResult } from '@lucidity/shared';
import { downloadAttachment } from './attachmentDownload';

const bytes = Buffer.alloc(ATTACHMENT_READ_CHUNK_BYTES + 7, 'a');
const attachment = {
  id: '01900000-0000-7000-8000-000000000088',
  name: 'output.pdf',
  mediaType: 'application/pdf',
  size: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex'),
  origin: 'generated' as const,
};
const requestId = '01900000-0000-7000-8000-000000000099';
function fixture(change?: (response: AttachmentReadResult) => AttachmentReadResult) {
  const writes: Uint8Array[] = [],
    offsets: number[] = [];
  const hash = createHash('sha256');
  return {
    writes,
    offsets,
    io: {
      assertActive() {},
      progress() {},
      write: (part: Uint8Array) => {
        writes.push(part);
      },
      updateHash: (part: Uint8Array) => {
        hash.update(part);
      },
      digest: () => hash.digest('hex'),
      read: async (command: {
        attachmentId: string;
        requestId: string;
        offset: number;
        length: number;
      }) => {
        assert.equal(command.attachmentId, attachment.id);
        assert.equal(command.requestId, requestId);
        assert.ok(command.length <= ATTACHMENT_READ_CHUNK_BYTES);
        offsets.push(command.offset);
        const response = {
          attachment,
          offset: command.offset,
          base64: bytes
            .subarray(command.offset, command.offset + command.length)
            .toString('base64'),
          eof: command.offset + command.length === bytes.length,
        };
        return change ? change(response) : response;
      },
    },
  };
}
test('downloads bounded slices and verifies the complete digest before completion', async () => {
  const f = fixture();
  await downloadAttachment(attachment, requestId, f.io);
  assert.deepEqual(f.offsets, [0, ATTACHMENT_READ_CHUNK_BYTES]);
  assert.deepEqual(Buffer.concat(f.writes), bytes);
});
test('rejects wrong identity, offset, truncated bytes, tombstones and changed digest before caching', async () => {
  for (const change of [
    (r: AttachmentReadResult) => ({ ...r, offset: 1 }),
    (r: AttachmentReadResult) => ({ ...r, base64: 'YQ==' }),
    (r: AttachmentReadResult) => ({
      ...r,
      attachment: { ...r.attachment, deleted: true as const },
    }),
    (r: AttachmentReadResult) => ({
      ...r,
      attachment: { ...r.attachment, sha256: '0'.repeat(64) },
    }),
  ]) {
    const f = fixture(change);
    await assert.rejects(downloadAttachment(attachment, requestId, f.io));
    assert.equal(f.writes.length, 0);
  }
  const corrupt = fixture((r) => ({
    ...r,
    base64: Buffer.alloc(Buffer.from(r.base64, 'base64').length).toString('base64'),
  }));
  await assert.rejects(
    downloadAttachment(attachment, requestId, corrupt.io),
    /verification failed/
  );
});
test('account switch during a read prevents writing its late bytes', async () => {
  const f = fixture();
  let checks = 0;
  await assert.rejects(
    downloadAttachment(attachment, requestId, {
      ...f.io,
      assertActive() {
        if (++checks === 2) throw Error('account changed');
      },
    }),
    /account changed/
  );
  assert.equal(f.writes.length, 0);
});
