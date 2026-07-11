// Types come from the local ambient shim (whisper-rn.d.ts) — whisper.rn's `exports` map has no
// "." entry and a malformed `react-native` target, so bare `from 'whisper.rn'` doesn't resolve.
// The `whisper.rn/...index.js` specifiers are what Metro resolves at runtime (the `./*` map sends
// them at the compiled `lib/module/*`). Native modules are imported LAZILY so importing this file
// at app start never touches native code — an unlinked module would otherwise crash with
// `new NativeEventEmitter(null)`.
import type { WhisperContext, WhisperVadContext } from 'whisper.rn/index.js';
import type {
  RealtimeTranscriber as RealtimeTranscriberType,
  RealtimeTranscribeEvent,
} from 'whisper.rn/realtime-transcription/index.js';
import type { SttEngine, SttStartOptions } from '../types';
import { modelPath, isInstalled } from '../modelStore';
// Silero VAD weights (~880 KB), bundled so speech detection is always available offline. Metro
// treats `.bin` as an asset (metro.config.js), so this import is just an asset id at bundle time.
import VAD_MODEL from '../../../assets/ggml-silero-v6.2.0.bin';

/**
 * On-device Whisper STT (#296), consuming a model downloaded via the #295 catalog.
 *
 * Uses whisper.rn 0.6.0's `RealtimeTranscriber` with the Silero VAD (voice activity detection)
 * gating transcription. This is the crucial fix for the earlier `transcribeRealtime` approach,
 * which had no VAD: Whisper (trained on captioned audio) hallucinates phrases during silence, so
 * "no new words → stop" never triggered and the mic listened forever. With VAD, Whisper only
 * transcribes detected speech — during silence nothing is emitted, so the caller's trailing-silence
 * timer (`useVoiceInput`) fires reliably and one-shot capture works.
 *
 * We emit each slice's text as a live partial (`onPartial`); the caller owns end-of-turn. A slice
 * is finalized on a VAD speech-end (`RealtimeTranscriber` auto-advances), and realtime refinements
 * for the current slice replace that slice's text, so `joined()` is always the best transcript so far.
 */
export class WhisperStt implements SttEngine {
  readonly id: string;
  readonly label = 'Whisper (on-device)';
  readonly supportsPartials = true;

  private ctx: WhisperContext | null = null;
  private vad: WhisperVadContext | null = null;
  private transcriber: RealtimeTranscriberType | null = null;
  private opts: SttStartOptions | null = null;
  // sliceIndex → latest text for that slice. Concatenated (in index order) into the full transcript.
  private slices = new Map<number, string>();

  constructor(private readonly modelId: string) {
    this.id = `whisper-${modelId}`;
  }

  async isAvailable(): Promise<boolean> {
    return isInstalled(this.modelId); // the model file must be downloaded
  }

  // Reuse the mic permission expo-speech-recognition already requests (its plugin sets
  // NSMicrophoneUsageDescription) — whisper's PCM capture uses the same OS grant.
  async requestPermissions(): Promise<boolean> {
    try {
      const { ExpoSpeechRecognitionModule } = await import('expo-speech-recognition');
      const res = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      return !!res.granted;
    } catch {
      return false;
    }
  }

  /** Best transcript so far: every slice's latest text, joined in slice order. */
  private joined(): string {
    return [...this.slices.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, t]) => t)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private async ensureCtx(): Promise<WhisperContext> {
    // Metal-first: skip the Core ML encoder (an extra per-device compiled artifact) until latency
    // demands it. Loaded on first capture, released on dispose().
    if (!this.ctx) {
      const { initWhisper } = await import('whisper.rn/index.js');
      this.ctx = await initWhisper({ filePath: modelPath(this.modelId), useCoreMLIos: false });
    }
    return this.ctx;
  }

  private async ensureVad(): Promise<WhisperVadContext> {
    if (!this.vad) {
      const { initWhisperVad } = await import('whisper.rn/index.js');
      this.vad = await initWhisperVad({ filePath: VAD_MODEL, useGpu: true });
    }
    return this.vad;
  }

  async start(opts: SttStartOptions): Promise<void> {
    // Tear down any prior session first (RealtimeTranscriber.start throws if already active).
    await this.teardownTranscriber();

    const ctx = await this.ensureCtx();
    const vadCtx = await this.ensureVad();
    const { RealtimeTranscriber, RingBufferVad } =
      await import('whisper.rn/realtime-transcription/index.js');
    const { AudioPcmStreamAdapter } =
      await import('whisper.rn/realtime-transcription/adapters/AudioPcmStreamAdapter.js');

    this.opts = opts;
    this.slices.clear();

    // 'default' preset (threshold 0.5) balances catching quiet speech vs. false-triggering on
    // noise; the RingBufferVad keeps a 1s pre-roll so the first word isn't clipped.
    const ringVad = new RingBufferVad(vadCtx, { vadPreset: 'default' });
    const audioStream = new AudioPcmStreamAdapter(); // 16 kHz mono PCM from the mic

    const transcriber = new RealtimeTranscriber(
      { whisperContext: ctx, vadContext: ringVad, audioStream },
      {
        // Long slice cap; VAD auto-slices on each speech-end, so slices stay short in practice.
        audioSliceSec: 30,
        transcribeOptions: {
          language: opts.lang ?? 'en',
          // initial_prompt biasing — stronger than Apple's contextualStrings for our jargon.
          prompt: opts.contextualStrings?.length ? opts.contextualStrings.join(', ') : undefined,
        },
      },
      {
        onTranscribe: (e: RealtimeTranscribeEvent) => {
          const text = (e.data?.result ?? '').trim();
          if (!text) return;
          this.slices.set(e.sliceIndex, text); // replace this slice's text with the latest
          this.opts?.onPartial?.(this.joined());
        },
        onError: (m) => this.opts?.onError?.(typeof m === 'string' ? m : 'Transcription error'),
      }
    );
    this.transcriber = transcriber;
    await transcriber.start();
  }

  /** Stop the mic + release the transcriber (not the model/VAD contexts — those persist). */
  private async teardownTranscriber(): Promise<void> {
    const t = this.transcriber;
    this.transcriber = null;
    if (t) {
      try {
        await t.stop();
      } catch {
        // already stopping
      }
      try {
        await t.release();
      } catch {
        // already released
      }
    }
  }

  async stop(): Promise<void> {
    const final = this.joined();
    await this.teardownTranscriber();
    if (final) this.opts?.onFinal(final);
  }

  async abort(): Promise<void> {
    await this.teardownTranscriber();
    this.slices.clear();
  }

  // Release the heavy contexts when voice mode closes — a loaded model holds hundreds of MB.
  async dispose(): Promise<void> {
    await this.teardownTranscriber();
    try {
      await this.vad?.release();
    } catch {
      // already released
    }
    try {
      await this.ctx?.release();
    } catch {
      // already released
    }
    this.vad = null;
    this.ctx = null;
    this.slices.clear();
  }
}
