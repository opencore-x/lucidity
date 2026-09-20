import type { SpeechModel } from '@lucidity/shared';

/** Engines own inference; the service owns selection, file lifetime, and request limits. */
export interface SpeechEngine {
  readonly models: readonly SpeechModel[];
  availability(): { available: boolean; reason?: string };
  transcribe(input: {
    path: string;
    modelId: string;
    signal?: AbortSignal;
  }): Promise<{ text: string; durationSeconds: number }>;
  dispose(): void;
}
