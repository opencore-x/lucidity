import { z } from 'zod';
import { HarnessFileSchema } from './files.js';

export const FILE_UPLOAD_MAX_BYTES = 100 * 1024 * 1024;
export const FILE_UPLOAD_CHUNK_BYTES = 192 * 1024;
export const FileUploadIdSchema = z.uuid();
export const FileUploadMetadataSchema = HarnessFileSchema.pick({ name: true, mediaType: true }).extend({
  fileId: FileUploadIdSchema,
  size: z.number().int().positive().max(FILE_UPLOAD_MAX_BYTES),
  // A native file digest detects changed source bytes when resuming an upload.
  md5: z.string().regex(/^[a-f0-9]{32}$/),
});
export const FileUploadCommandSchema = z.discriminatedUnion('action', [
  FileUploadMetadataSchema.extend({ action: z.literal('start') }),
  z.object({ action: z.literal('chunk'), fileId: FileUploadIdSchema,
    offset: z.number().int().nonnegative().max(FILE_UPLOAD_MAX_BYTES),
    base64: z.string().min(4).max(FILE_UPLOAD_CHUNK_BYTES / 3 * 4) }),
  z.object({ action: z.literal('finish'), fileId: FileUploadIdSchema }),
  z.object({ action: z.literal('cancel'), fileId: FileUploadIdSchema }),
]);
export const FileUploadReceiptSchema = z.object({
  fileId: FileUploadIdSchema,
  offset: z.number().int().nonnegative().max(FILE_UPLOAD_MAX_BYTES),
  ready: z.boolean(),
});
export type FileUploadMetadata = z.infer<typeof FileUploadMetadataSchema>;
export type FileUploadCommand = z.infer<typeof FileUploadCommandSchema>;
export type FileUploadReceipt = z.infer<typeof FileUploadReceiptSchema>;
