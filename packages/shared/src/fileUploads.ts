import { z } from 'zod';
import { HarnessFileSchema } from './files.js';
import { ChatAttachmentPreviewSchema, ChatAttachmentSchema } from './chatAttachments.js';

export const FILE_UPLOAD_MAX_BYTES = 100 * 1024 * 1024;
/** What a client sends to a computer that does not advertise `chat-attachments`. */
export const FILE_UPLOAD_CHUNK_BYTES = 192 * 1024;
/** The largest chunk a current computer accepts; its start receipt repeats the value. */
export const FILE_UPLOAD_MAX_CHUNK_BYTES = 1024 * 1024;
/** Chunks a client may have outstanding at once against a current computer. */
export const FILE_UPLOAD_PIPELINE_DEPTH = 4;
export const FileUploadIdSchema = z.uuid();
export const FileUploadMetadataSchema = HarnessFileSchema.pick({ name: true, mediaType: true }).extend({
  fileId: FileUploadIdSchema,
  size: z.number().int().positive().max(FILE_UPLOAD_MAX_BYTES),
  // A native file digest detects changed source bytes when resuming an upload.
  md5: z.string().regex(/^[a-f0-9]{32}$/),
  caption: z.string().max(1000).optional(),
  /** A client-made preview replaces the computer's own generation. */
  preview: ChatAttachmentPreviewSchema.optional(),
});
export const FileUploadCommandSchema = z.discriminatedUnion('action', [
  FileUploadMetadataSchema.extend({ action: z.literal('start') }),
  z.object({ action: z.literal('chunk'), fileId: FileUploadIdSchema,
    offset: z.number().int().nonnegative().max(FILE_UPLOAD_MAX_BYTES),
    base64: z.string().min(4).max(Math.ceil(FILE_UPLOAD_MAX_CHUNK_BYTES / 3) * 4) }),
  z.object({ action: z.literal('finish'), fileId: FileUploadIdSchema }),
  z.object({ action: z.literal('cancel'), fileId: FileUploadIdSchema }),
]);
export const FileUploadReceiptSchema = z.object({
  fileId: FileUploadIdSchema,
  offset: z.number().int().nonnegative().max(FILE_UPLOAD_MAX_BYTES),
  ready: z.boolean(),
  /** Start receipts from a current computer: how big and how many chunks may be in flight. */
  chunkBytes: z.number().int().positive().max(FILE_UPLOAD_MAX_CHUNK_BYTES).optional(),
  inFlight: z.number().int().positive().max(16).optional(),
  /** Present once ready. */
  attachment: ChatAttachmentSchema.optional(),
});
export type FileUploadMetadata = z.infer<typeof FileUploadMetadataSchema>;
export type FileUploadCommand = z.infer<typeof FileUploadCommandSchema>;
export type FileUploadReceipt = z.infer<typeof FileUploadReceiptSchema>;
