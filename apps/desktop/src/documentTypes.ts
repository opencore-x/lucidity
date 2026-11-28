import { z } from 'zod';
import { FileUploadCommandSchema, FileUploadMetadataSchema } from '@lucidity/shared';

export const UploadedDocumentSchema = FileUploadMetadataSchema.extend({ identity: z.string().min(1) });
export type UploadedDocument = z.infer<typeof UploadedDocumentSchema>;
export const DocumentStageCommandSchema = z.union([
  FileUploadMetadataSchema.omit({ md5: true, fileId: true }).extend({ action: z.literal('start') }),
  FileUploadCommandSchema.options[1],
  FileUploadCommandSchema.options[2],
  FileUploadCommandSchema.options[3],
]);
export type DocumentStageCommand = z.infer<typeof DocumentStageCommandSchema>;
