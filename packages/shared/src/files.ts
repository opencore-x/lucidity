import { z } from 'zod';

/** Documents travel with the durable turn, bounded like the existing inline image payloads. */
export const FILE_MAX_BYTES = 10 * 1024 * 1024;
export const FILE_MAX_COUNT = 6;
export const HarnessFileSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(180)
    .refine((name) => !/[\\/\u0000-\u001f]/.test(name) && name !== '.' && name !== '..'),
  mediaType: z
    .string()
    .max(100)
    .regex(/^[a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+$/),
  dataBase64: z
    .string()
    .min(4)
    .max(Math.ceil(FILE_MAX_BYTES / 3) * 4),
});
export type HarnessFile = z.infer<typeof HarnessFileSchema>;
