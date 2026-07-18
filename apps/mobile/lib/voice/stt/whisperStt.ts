// Types come from the local ambient shim (whisper-rn.d.ts) — whisper.rn's `exports` map has no
// "." entry and a malformed `react-native` target, so bare `from 'whisper.rn'` doesn't resolve.
// The `whisper.rn/index.js` specifier is what Metro resolves at runtime (the `./*` map sends it at
// the compiled `lib/module/index.js`). The native module is imported LAZILY so importing this file
// at app start never touches native code — an unlinked module would otherwise crash with
// `new NativeEventEmitter(null)`.
import type { WhisperContext, TranscribeRealtimeEvent } from 'whisper.rn/index.js';
import type { SttEngine, SttStartOptions } from '../types';
import { modelPath, isInstalled } from '../modelStore';

// Whisper labels non-speech sounds in brackets/parentheses — "(background murmurs)", "[BLANK_AUDIO]",
// "(wind blowing)", "♪ music ♪" — especially when the mic is open but nobody's talking. Strip them so
// room noise never reaches Lucid as a message. If only annotations were heard, this returns "" and the
// turn commits nothing.
export function sanitizeTranscript(text: string): string {
  const cleaned = (text ?? '')
    .replace(/\([^)]*\)/g, ' ') // (background noise)
    .replace(/\[[^\]]*\]/g, ' ') // [BLANK_AUDIO], [MUSIC]
    .replace(/\*[^*]*\*/g, ' ') // *laughs*
    .replace(/[♪♫]+/g, ' ') // musical-note runs
    .replace(/\s+/g, ' ')
    .trim();
  // Nothing but annotations / punctuation left → treat as nothing said.
  return /[a-zA-Z0-9]/.test(cleaned) ? cleaned : '';
}

/**
 * On-device Whisper STT (#296), consuming a model downloaded via the #295 catalog.
 *
 * Uses whisper.rn 0.5.5's built-in `context.transcribeRealtime()`, which captures the mic itself
 * and streams live interim results (no external PCM stream, no separate VAD). We drive end-of-turn
 * explicitly from the UI (tap-to-talk: the second tap → `stop()`), so there's no reliance on silence
 * detection — which is exactly what made the older auto-stop unreliable (Whisper hallucinates words
 * during silence, so a trailing-silence timer never fired). `stop()` ends capture and commits the
 * accumulated transcript; `abort()` ends capture and discards it (barge-in / voice mode off).
 *
 * (0.6.0 dropped `transcribeRealtime` for a `RealtimeTranscriber` whose `SliceManager.addAudioData`
 * recursed until it OOM'd before transcribing a slice — see git history / #135. We stay on 0.5.5.)
 */
export class WhisperStt implements SttEngine {
  readonly id: string;
  readonly label = 'Whisper (on-device)';
  readonly supportsPartials = true; // transcribeRealtime streams interim results

  private ctx: WhisperContext | null = null;
  private stopFn: (() => Promise<void>) | null = null;
  private lastText = '';
  private opts: SttStartOptions | null = null;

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

  private async ensureCtx(): Promise<WhisperContext> {
    // Metal-first: skip the Core ML encoder (an extra per-device compiled artifact) until latency
    // demands it. Loaded on first capture, released on dispose().
    if (!this.ctx) {
      const { initWhisper } = await import('whisper.rn/index.js');
      this.ctx = await initWhisper({ filePath: modelPath(this.modelId), useCoreMLIos: false });
    }
    return this.ctx;
  }

  async start(opts: SttStartOptions): Promise<void> {
    const ctx = await this.ensureCtx();
    this.opts = opts;
    this.lastText = '';
    const { stop, subscribe } = await ctx.transcribeRealtime({
      language: opts.lang ?? 'en',
      // We stop on the user's release, not on a timer, so beat the 30s default with plenty of room;
      // slice under 30s so whisper's fixed 30s processing window stays performant.
      realtimeAudioSec: 300,
      realtimeAudioSliceSec: 20,
      realtimeAudioMinSec: 1,
      // initial_prompt biasing — stronger than Apple's contextualStrings for our jargon.
      prompt: opts.contextualStrings?.length ? opts.contextualStrings.join(', ') : undefined,
      // Mix with others so an auto-spoken reply (TTS) isn't cut off when the mic opens; restore the
      // prior session on stop so playback resumes normally after a turn.
      audioSessionOnStartIos: {
        category: 'PlayAndRecord',
        options: ['MixWithOthers'],
        mode: 'Default',
      },
      audioSessionOnStopIos: 'restore',
    });
    this.stopFn = stop;
    subscribe((e: TranscribeRealtimeEvent) => {
      if (e?.error) {
        console.warn('[whisperStt] realtime error (non-fatal):', e.error);
        return;
      }
      const t = this.textOf(e);
      if (t) {
        this.lastText = t;
        opts.onPartial?.(t); // live interim transcript → mirrors into the composer
      }
    });
  }

  /** Best transcript in a realtime event: a multi-slice recording carries each slice's text in
   *  `slices` (join them), otherwise the single running result in `data.result`. Non-speech
   *  annotations (background noise, music) are stripped — see {@link sanitizeTranscript}. */
  private textOf(e: TranscribeRealtimeEvent): string {
    const raw = e?.slices?.length
      ? e.slices.map((s) => s.data?.result ?? '').join(' ')
      : (e?.data?.result ?? '');
    return sanitizeTranscript(raw);
  }

  /** Stop capturing and commit the accumulated transcript (the user's second mic tap). */
  async stop(): Promise<void> {
    const stopFn = this.stopFn;
    this.stopFn = null;
    try {
      await stopFn?.();
    } catch {
      // already stopped
    }
    if (this.lastText) this.opts?.onFinal(this.lastText);
  }

  /** Stop capturing WITHOUT committing (barge-in / voice mode off / discard). */
  async abort(): Promise<void> {
    const stopFn = this.stopFn;
    this.stopFn = null;
    this.lastText = '';
    try {
      await stopFn?.();
    } catch {
      // already stopped
    }
  }

  // Release the heavy context when voice mode closes — a loaded model holds hundreds of MB.
  async dispose(): Promise<void> {
    await this.abort();
    try {
      await this.ctx?.release();
    } catch {
      // already released
    }
    this.ctx = null;
  }
}
