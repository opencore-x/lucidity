import { z } from 'zod';

export const VIDEO_MAX_CLIPS = 3;
export const VIDEO_MAX_BYTES = 100 * 1024 * 1024;
export const VIDEO_MAX_SECONDS = 120;
export const VIDEO_CHUNK_BYTES = 192 * 1024;
export const VideoIdSchema = z.uuid();
export const VideoUploadCommandSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('start'),
    videoId: VideoIdSchema,
    size: z.number().int().positive().max(VIDEO_MAX_BYTES),
    name: z
      .string()
      .min(1)
      .max(180)
      .refine((value) => !/[\\/\u0000-\u001f]/.test(value)),
  }),
  z.object({
    action: z.literal('chunk'),
    videoId: VideoIdSchema,
    offset: z.number().int().nonnegative().max(VIDEO_MAX_BYTES),
    base64: z
      .string()
      .min(4)
      .max((VIDEO_CHUNK_BYTES / 3) * 4),
  }),
  z.object({ action: z.literal('finish'), videoId: VideoIdSchema }),
  z.object({ action: z.literal('cancel'), videoId: VideoIdSchema }),
]);
export const VideoUploadReceiptSchema = z.object({
  videoId: VideoIdSchema,
  offset: z.number().int().nonnegative().max(VIDEO_MAX_BYTES),
  ready: z.boolean(),
});
export type VideoUploadCommand = z.infer<typeof VideoUploadCommandSchema>;
export type VideoUploadReceipt = z.infer<typeof VideoUploadReceiptSchema>;
