import { z } from 'zod';
import { HarnessFileSchema } from './files.js';
import { VIDEO_MAX_BYTES } from './videos.js';

/** One attachment body, upload, import or adopted clip. Videos are capped per clip at VIDEO_MAX_BYTES;
 *  the video cache's 500 MiB is a total reservation, not a clip size. */
export const ATTACHMENT_MAX_BYTES = Math.max(100 * 1024 * 1024, VIDEO_MAX_BYTES);
/** Largest slice a single read returns. */
export const ATTACHMENT_READ_CHUNK_BYTES = 1024 * 1024;
export const ATTACHMENT_PREVIEW_MAX_EDGE = 128;
export const ATTACHMENT_PREVIEW_MAX_BASE64 = 16_384;
export const ChatAttachmentIdSchema = z.uuid();
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);

/** A small JPEG for lists; the full bytes come from a bound read. */
export const ChatAttachmentPreviewSchema = z.object({
  mediaType: z.literal('image/jpeg'),
  width: z.number().int().min(1).max(ATTACHMENT_PREVIEW_MAX_EDGE),
  height: z.number().int().min(1).max(ATTACHMENT_PREVIEW_MAX_EDGE),
  dataBase64: z.string().min(4).max(ATTACHMENT_PREVIEW_MAX_BASE64),
});
export type ChatAttachmentPreview = z.infer<typeof ChatAttachmentPreviewSchema>;

/** What history carries. Bytes stay on the computer; this never holds a computer path. */
export const ChatAttachmentSchema = HarnessFileSchema.pick({ name: true, mediaType: true }).extend({
  id: ChatAttachmentIdSchema,
  size: z.number().int().positive().max(ATTACHMENT_MAX_BYTES),
  sha256,
  origin: z.enum(['upload', 'generated']),
  caption: z.string().max(1000).optional(),
  preview: ChatAttachmentPreviewSchema.optional(),
  deleted: z.literal(true).optional(),
});
export type ChatAttachment = z.infer<typeof ChatAttachmentSchema>;

/** Reads are bound to the retained request that owns the attachment, never to the id alone. */
export const AttachmentReadCommandSchema = z.object({
  attachmentId: ChatAttachmentIdSchema,
  requestId: z.uuidv7(),
  offset: z.number().int().nonnegative().max(ATTACHMENT_MAX_BYTES),
  length: z.number().int().min(1).max(ATTACHMENT_READ_CHUNK_BYTES),
});
export type AttachmentReadCommand = z.infer<typeof AttachmentReadCommandSchema>;
export const AttachmentReadResultSchema = z.object({
  attachment: ChatAttachmentSchema,
  offset: z.number().int().nonnegative().max(ATTACHMENT_MAX_BYTES),
  base64: z.string(),
  eof: z.boolean(),
});
export type AttachmentReadResult = z.infer<typeof AttachmentReadResultSchema>;

export const AttachmentDeleteCommandSchema = z.object({
  attachmentId: ChatAttachmentIdSchema,
  requestId: z.uuidv7(),
});
export type AttachmentDeleteCommand = z.infer<typeof AttachmentDeleteCommandSchema>;

/** Loopback only: the daemon copies a file from a configured coding folder into the store. */
export const AttachmentImportCommandSchema = z.object({
  path: z.string().min(1).max(4096),
  caption: z.string().max(1000).optional(),
});
export type AttachmentImportCommand = z.infer<typeof AttachmentImportCommandSchema>;

export const ChatAttachmentReceiptSchema = z.object({
  type: z.literal('lucidity.attachment'),
  attachment: ChatAttachmentSchema,
});

/** Only called for successful results from Lucidity's attach_file tool. */
export function attachmentFromToolResult(content: unknown): ChatAttachment | undefined {
  const parse = (value: unknown) => {
    const result = ChatAttachmentReceiptSchema.safeParse(value);
    return result.success ? result.data.attachment : undefined;
  };
  if (typeof content === 'string') {
    if (content.length > 20_000) return undefined;
    try { return parse(JSON.parse(content)); } catch { return undefined; }
  }
  const direct = parse(content);
  if (direct) return direct;
  if (Array.isArray(content)) {
    for (const block of content) {
      if (block?.type !== 'text' || typeof block.text !== 'string' || block.text.length > 20_000) continue;
      try {
        const found = parse(JSON.parse(block.text));
        if (found) return found;
      } catch { /* Other text in a tool response is not an attachment. */ }
    }
  }
  return undefined;
}

export function withAttachment(attachments: ChatAttachment[] = [], attachment: ChatAttachment): ChatAttachment[] {
  const previous = attachments.find(item => item.id === attachment.id);
  // A stale accepted frame or late upload receipt cannot resurrect deleted content.
  const next = previous?.deleted && !attachment.deleted ? previous : attachment;
  return previous ? attachments.map(item => item.id === next.id ? next : item) : [...attachments, next];
}
