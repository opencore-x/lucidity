import { z } from 'zod';

// Reserve one of the six harness attachment slots for long prompt text.
export const REQUEST_IMAGE_LIMIT = 5;
export const RequestImageSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  caption: z.string().max(500).optional(),
  mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  dataBase64: z.string().min(4).max(5_000_000).regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/),
}).strict();
export const RequestImagesSchema = z.array(RequestImageSchema).max(REQUEST_IMAGE_LIMIT)
  .refine(images => images.reduce((size, image) => size + image.dataBase64.length, 0) <= 8_000_000, 'Images exceed the 6 MB request limit.');
export const RequestImageManifestSchema = z.array(RequestImageSchema.omit({ dataBase64: true }).extend({
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
})).max(REQUEST_IMAGE_LIMIT);
export type RequestImage = z.infer<typeof RequestImageSchema>;
export type RequestImageManifest = z.infer<typeof RequestImageManifestSchema>;
