// Types come from the local ambient shim (whisper-rn.d.ts) — whisper.rn's `exports` map has no
// "." entry and a malformed `react-native` target, so `from 'whisper.rn'` doesn't resolve.
// The `whisper.rn/index.js` specifier is what Metro resolves at runtime (as the reference example
// uses). The native module is loaded LAZILY so importing this file at app start never touches
// native code — an unlinked native module would otherwise crash with `new NativeEventEmitter(null)`.
import type { WhisperContext, TranscribeRealtimeEvent } from 'whisper.rn/index.js';
import type { SttEngine, SttStartOptions } from '../types';
import { modelPath, isInstalled } from '../modelStore';

type WhisperModule = typeof import('whisper.rn/index.js');
async function getWhisper(): Promise<WhisperModule> {
  return import('whisper.rn/index.js');
}

/**
 * On-device Whisper STT (#296), consuming a model downloaded via the #295 catalog.
 *
 * Uses whisper.rn's built-in `transcribeRealtime()` (pinned 0.5.5) — it captures the mic itself
 * and streams live interim results. Its one sharp edge: a realtime session must be FULLY stopped
 * before another starts, or the native side rejects with "The context is already capturing".
 * `stop()` returns before the capture has actually ended; the true end is signalled by a realtime
 * event with `isCapturing: false`. So we track `capturing` and `waitForStopped()` on that event,
 * and `start()`/`stop()`/`abort()` all wait for a clean stop before proceeding.
 */
export class WhisperStt implements SttEngine {
  readonly id: string;
  readonly label = 'Whisper (on-device)';
  readonly supportsPartials = true;

  private ctx: WhisperContext | null = null;
  private stopFn: (() => Promise<void>) | null = null;
  private lastText = '';
  private opts: SttStartOptions | null = null;
  private capturing = false;
  private stopWaiters: Array<() => void> = [];

  constructor(private readonly modelId: string) {
    this.id = `whisper-${modelId}`;
  }

  async isAvailable(): Promise<boolean> {
    return isInstalled(this.modelId); // the model file must be downloaded
  }

  // Reuse the mic permission expo-speech-recognition already requests (its plugin sets
  // NSMicrophoneUsageDescription) — whisper's realtime capture uses the same OS grant.
  async requestPermissions(): Promise<boolean> {
    try {
      const { ExpoSpeechRecognitionModule } = await import('expo-speech-recognition');
      const res = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      return !!res.granted;
    } catch {
      return false;
    }
  }

  private signalStopped(): void {
    this.capturing = false;
    this.stopFn = null;
    const waiters = this.stopWaiters;
    this.stopWaiters = [];
    waiters.forEach((fn) => fn());
  }

  /** Resolve once the realtime session has truly ended (its `isCapturing:false` event), with a
   *  timeout so a missed event can't wedge the mic permanently. */
  private waitForStopped(timeoutMs = 4000): Promise<void> {
    if (!this.capturing) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const t = setTimeout(resolve, timeoutMs);
      this.stopWaiters.push(() => {
        clearTimeout(t);
        resolve();
      });
    });
  }

  private async ensureCtx(): Promise<WhisperContext> {
    // Metal-first: skip the Core ML encoder (an extra per-device compiled artifact) until
    // latency demands it. Loaded on first capture, released on dispose().
    if (!this.ctx) {
      const { initWhisper } = await getWhisper();
      this.ctx = await initWhisper({ filePath: modelPath(this.modelId), useCoreMLIos: false });
    }
    return this.ctx;
  }

  async start(opts: SttStartOptions): Promise<void> {
    // Make sure any previous realtime session is fully stopped, or transcribeRealtime rejects.
    if (this.capturing || this.stopFn) {
      try {
        await this.stopFn?.();
      } catch {
        // already stopping
      }
      await this.waitForStopped();
    }
    const ctx = await this.ensureCtx();
    const { AudioSessionIos } = await getWhisper();
    this.opts = opts;
    this.lastText = '';
    const { stop, subscribe } = await ctx.transcribeRealtime({
      language: opts.lang ?? 'en',
      // Beat whisper's 30s default window so we only stop on our tap/silence timer; slice <30s
      // keeps each chunk performant.
      realtimeAudioSec: 300,
      realtimeAudioSliceSec: 20,
      realtimeAudioMinSec: 2,
      // initial_prompt biasing — stronger than Apple's contextualStrings for our jargon.
      prompt: opts.contextualStrings?.length ? opts.contextualStrings.join(', ') : undefined,
      audioSessionOnStartIos: {
        category: AudioSessionIos.Category.PlayAndRecord,
        options: [AudioSessionIos.CategoryOption.MixWithOthers],
        mode: AudioSessionIos.Mode.Default,
      },
      audioSessionOnStopIos: 'restore',
    });
    this.stopFn = stop;
    this.capturing = true;
    subscribe((event: TranscribeRealtimeEvent) => {
      const text = (event.data?.result ?? '').trim();
      if (text) {
        this.lastText = text;
        opts.onPartial?.(text); // live interim transcript → mirrors into the composer
      }
      // The session has fully wound down — release the wait so the next capture can start.
      if (event.isCapturing === false) this.signalStopped();
    });
  }

  async stop(): Promise<void> {
    const final = this.lastText.trim();
    try {
      await this.stopFn?.();
    } catch {
      // already stopping
    }
    await this.waitForStopped();
    if (final) this.opts?.onFinal(final);
  }

  async abort(): Promise<void> {
    try {
      await this.stopFn?.();
    } catch {
      // already stopping
    }
    await this.waitForStopped();
    this.lastText = '';
  }

  // Release the context when voice mode closes — a loaded model holds hundreds of MB resident.
  async dispose(): Promise<void> {
    try {
      await this.stopFn?.();
      await this.waitForStopped();
      await this.ctx?.release();
    } catch {
      // already released
    }
    this.ctx = null;
    this.capturing = false;
    this.stopFn = null;
  }
}
