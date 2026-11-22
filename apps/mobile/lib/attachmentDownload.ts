import {
  ATTACHMENT_READ_CHUNK_BYTES,
  AttachmentReadResultSchema,
  type ChatAttachment,
  type AttachmentReadCommand,
  type AttachmentReadResult,
} from '@lucidity/shared';

/** Verify every bound response before writing, with only one slice held in memory. */
export async function downloadAttachment(
  attachment: ChatAttachment,
  requestId: string,
  io: {
    read(command: AttachmentReadCommand): Promise<AttachmentReadResult>;
    write(bytes: Uint8Array): void;
    updateHash(bytes: Uint8Array): void;
    digest(): string;
    assertActive(): void;
    progress(fraction: number): void;
  }
) {
  if (attachment.deleted) throw new Error('This attachment was deleted.');
  let offset = 0;
  while (offset < attachment.size) {
    io.assertActive();
    const length = Math.min(ATTACHMENT_READ_CHUNK_BYTES, attachment.size - offset);
    const result = AttachmentReadResultSchema.parse(
      await io.read({ attachmentId: attachment.id, requestId, offset, length })
    );
    io.assertActive();
    if (
      result.attachment.deleted ||
      result.attachment.id !== attachment.id ||
      result.attachment.sha256 !== attachment.sha256 ||
      result.attachment.size !== attachment.size ||
      result.offset !== offset ||
      result.base64.length > Math.ceil(length / 3) * 4
    )
      throw new Error('The attachment changed. Refresh the conversation and try again.');
    const decoded = atob(result.base64);
    if (decoded.length !== length || result.eof !== (offset + length === attachment.size))
      throw new Error('The attachment download was incomplete. Try again.');
    const bytes = Uint8Array.from(decoded, (c) => c.charCodeAt(0));
    io.updateHash(bytes);
    io.write(bytes);
    offset += length;
    io.progress(offset / attachment.size);
  }
  io.assertActive();
  if (io.digest() !== attachment.sha256)
    throw new Error('Attachment verification failed. Try downloading again.');
}
