import { z } from 'zod';
import { SpeechAudioSchema } from './speech.js';

export const MAX_CAPTURE_BYTES = 2 * 1024 * 1024;
export const MAX_CAPTURE_SECONDS = 120;
export const VoiceCaptureAudioSchema = SpeechAudioSchema.extend({
  format: z.literal('m4a'),
  base64: SpeechAudioSchema.shape.base64.refine(
    (value) => value.length <= 4 * Math.ceil(MAX_CAPTURE_BYTES / 3),
  ),
});
export const VoiceCaptureInputSchema = z
  .object({
    captureId: z.uuid(),
    audio: VoiceCaptureAudioSchema,
  })
  .strict();
export const VoiceCaptureReceiptSchema = z.object({
  captureId: z.uuid(),
  state: z.enum([
    'queued',
    'transcribing',
    'acting',
    'done',
    'failed',
    'uncertain',
  ]),
  transcript: z.string().max(8000).optional(),
  result: z.string().max(4000).optional(),
  message: z.string().max(1000).optional(),
  updatedAt: z.string().datetime(),
});
export type VoiceCaptureReceipt = z.infer<typeof VoiceCaptureReceiptSchema>;
export type VoiceCaptureInput = z.infer<typeof VoiceCaptureInputSchema>;
