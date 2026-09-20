import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_SPEECH_MODEL,
  MAX_SPEECH_BYTES,
  SpeechAudioSchema,
  SpeechTranscriptSchema,
  type ComputerSpeech,
  type SpeechAudio,
  type SpeechTranscript,
} from '@lucidity/shared';
import type { SpeechEngine } from './types.js';

export class SpeechService {
  private readonly registry = new Map<string, SpeechEngine>();
  private busy = false;

  constructor(
    engines: SpeechEngine[],
    private readonly selectedModel: () => string | undefined,
    private readonly temporaryRoot = tmpdir(),
  ) {
    for (const engine of engines) {
      for (const model of engine.models) {
        if (this.registry.has(model.id))
          throw new Error(`Duplicate speech model: ${model.id}`);
        this.registry.set(model.id, engine);
      }
    }
  }

  validateModel(modelId: string): void {
    if (!this.registry.has(modelId))
      throw new Error('That speech model is not available on this computer.');
  }

  view(): ComputerSpeech {
    const selected = this.selectedModel() ?? DEFAULT_SPEECH_MODEL;
    const engine = this.registry.get(selected);
    return {
      models: [...this.registry].map(
        ([id, provider]) => provider.models.find((model) => model.id === id)!,
      ),
      ...(engine?.availability() ?? {
        available: false,
        reason: 'Choose an available speech model in computer settings.',
      }),
    };
  }

  async transcribe(
    audio: SpeechAudio,
    signal?: AbortSignal,
  ): Promise<SpeechTranscript> {
    signal?.throwIfAborted();
    const parsed = SpeechAudioSchema.safeParse(audio);
    if (!parsed.success)
      throw new Error('Use a supported recording under 10 MB.');
    const bytes = Buffer.from(parsed.data.base64, 'base64');
    if (
      !bytes.length ||
      bytes.length > MAX_SPEECH_BYTES ||
      bytes.toString('base64') !== parsed.data.base64
    ) {
      throw new Error('The audio recording is incomplete or too large.');
    }
    // Resolve once, so a settings change applies to the next recording.
    const modelId = this.selectedModel() ?? DEFAULT_SPEECH_MODEL;
    this.validateModel(modelId);
    const engine = this.registry.get(modelId)!;
    const status = engine.availability();
    if (!status.available)
      throw new Error(status.reason ?? 'Speech recognition is unavailable.');
    if (this.busy)
      throw new Error(
        'Your computer is transcribing another recording. Keep this recording and retry shortly.',
      );
    this.busy = true;
    let directory: string | undefined;
    try {
      directory = await mkdtemp(join(this.temporaryRoot, 'lucidity-speech-'));
      const path = join(directory, `recording.${parsed.data.format}`);
      await writeFile(path, bytes, { mode: 0o600 });
      signal?.throwIfAborted();
      const result = await engine.transcribe({ path, modelId, signal });
      signal?.throwIfAborted();
      const transcript = SpeechTranscriptSchema.parse({
        ...result,
        text: result.text.trim(),
        modelId,
      });
      if (!transcript.text)
        throw new Error('No speech was detected in this recording.');
      return transcript;
    } finally {
      try {
        if (directory) await rm(directory, { recursive: true, force: true });
      } finally {
        this.busy = false;
      }
    }
  }

  dispose(): void {
    for (const engine of new Set(this.registry.values())) engine.dispose();
  }
}
