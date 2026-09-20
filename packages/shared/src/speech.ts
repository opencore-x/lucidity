import { z } from 'zod';

export const DEFAULT_SPEECH_MODEL = 'parakeet-tdt-0.6b-v2';
export const MAX_SPEECH_BYTES = 10 * 1024 * 1024;
export const MAX_SPEECH_SECONDS = 300;
// Allows a cold model download. Clients must preserve their recording on timeout/disconnect.
export const SPEECH_REQUEST_TIMEOUT_MS = 10 * 60 * 1000;
export const SpeechModelIdSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-zA-Z0-9._-]+$/);
export const SpeechModelSchema = z.object({
  id: SpeechModelIdSchema,
  label: z.string(),
  description: z.string(),
});
export type SpeechModel = z.infer<typeof SpeechModelSchema>;

export const ComputerSpeechSchema = z.object({
  models: z.array(SpeechModelSchema),
  available: z.boolean(),
  reason: z.string().optional(),
});
export type ComputerSpeech = z.infer<typeof ComputerSpeechSchema>;

// Complete files only. No user-supplied computer paths, URLs, or executable names.
export const SpeechAudioSchema = z.object({
  format: z.enum(['wav', 'm4a', 'mp3', 'caf']),
  base64: z
    .string()
    .min(4)
    .max(4 * Math.ceil(MAX_SPEECH_BYTES / 3))
    .regex(/^[A-Za-z0-9+/]*={0,2}$/)
    .refine((value) => value.length % 4 === 0),
});
export type SpeechAudio = z.infer<typeof SpeechAudioSchema>;

export const SpeechTranscriptSchema = z.object({
  text: z.string().max(100_000),
  modelId: SpeechModelIdSchema,
  durationSeconds: z.number().positive().max(MAX_SPEECH_SECONDS),
});
export type SpeechTranscript = z.infer<typeof SpeechTranscriptSchema>;
