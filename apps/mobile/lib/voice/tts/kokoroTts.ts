import type { TtsClip, TtsEngine, TtsSpeakOptions } from '../types';
import { kokoroBridge } from './kokoroBridge';

/**
 * On-device Kokoro-82M TTS (#293) — the only reply voice. Reads the imperative handle published
 * by `<KokoroProvider>`/`KokoroInner` and speaks each sentence by running executorch inference →
 * playing the waveform via react-native-audio-api. $0, fully offline, Apache-2.0.
 *
 * Imports NO native code itself (only the bridge), so it's safe to construct at app start. Until
 * the model is downloaded + loaded (or if the native module isn't in the binary yet) it stays
 * SILENT — the robotic Apple voice was removed on purpose, so there's no fallback to a lesser
 * voice; a reply just isn't spoken until Kokoro is ready. `onDone` still fires so any queue
 * (useSpeakReply / speaker) advances cleanly.
 */

// Our rate is 0..1 (~0.5 natural, matching Settings slow/normal/fast = 0.4/0.5/0.6). Kokoro's
// `speed` is 1.0 = normal, higher = faster. Map 0.5→1.0, 0.4→~0.85, 0.6→~1.15.
function rateToSpeed(rate?: number): number {
  if (rate == null) return 1.0;
  return Math.max(0.5, Math.min(2.0, 1.0 + (rate - 0.5) * 1.5));
}

export class KokoroTts implements TtsEngine {
  readonly id = 'kokoro';
  readonly label = 'Kokoro (on-device)';
  private cancelled = false;

  async isAvailable(): Promise<boolean> {
    return kokoroBridge.getStatus().isReady;
  }

  async speak(text: string, opts?: TtsSpeakOptions): Promise<void> {
    const handle = kokoroBridge.getHandle();
    if (!handle || !handle.isReady()) {
      // Not downloaded/loaded yet (or native not linked) → silent, but advance the queue.
      opts?.onDone?.();
      return;
    }
    this.cancelled = false;
    try {
      const wave = await handle.forward(text, rateToSpeed(opts?.rate));
      if (this.cancelled) {
        opts?.onDone?.();
        return;
      }
      await handle.play(wave);
      opts?.onDone?.();
    } catch (e) {
      opts?.onError?.(e instanceof Error ? e.message : 'kokoro speech failed');
      opts?.onDone?.();
    }
  }

  /** Synthesize `text` now (the slow executorch inference) and hand back a clip that only PLAYS
   *  when asked. The caller (speaker.ts) synthesizes the next sentence while the current one plays,
   *  so the inference latency no longer lands as a gap between sentences. Never rejects: a synth
   *  failure becomes a clip that reports the error on play, so a prefetched clip abandoned by a
   *  barge-in can't surface as an unhandled rejection. */
  async synthesize(text: string, opts?: TtsSpeakOptions): Promise<TtsClip> {
    const handle = kokoroBridge.getHandle();
    if (!handle || !handle.isReady()) {
      // Not ready → a silent clip that still advances the caller's queue when played.
      return { play: async () => opts?.onDone?.() };
    }
    this.cancelled = false;
    const speed = rateToSpeed(opts?.rate);
    let wave: Float32Array;
    try {
      wave = await handle.forward(text, speed);
    } catch (first) {
      // A transient executorch failure would otherwise drop this whole sentence silently — the
      // queue just advances past it. Retry once before giving up, and if it still won't synth,
      // don't fail quietly: a dropped sentence should at least be visible in the logs.
      if (this.cancelled) return { play: async () => opts?.onDone?.() };
      try {
        wave = await handle.forward(text, speed);
      } catch (second) {
        const msg = second instanceof Error ? second.message : 'kokoro synth failed';
        console.warn(`[kokoro] synth failed twice, skipping sentence: ${msg}`);
        return {
          play: async () => {
            opts?.onError?.(msg);
            opts?.onDone?.();
          },
        };
      }
    }
    // Hand the freshly synthesized waveform to the diagnostics capture (no-op in normal playback).
    opts?.onWave?.(wave);
    return {
      play: async () => {
        if (this.cancelled) {
          opts?.onDone?.();
          return;
        }
        try {
          await handle.play(wave);
        } catch (e) {
          opts?.onError?.(e instanceof Error ? e.message : 'kokoro playback failed');
        }
        opts?.onDone?.();
      },
    };
  }

  async stop(): Promise<void> {
    this.cancelled = true;
    kokoroBridge.getHandle()?.stopPlayback();
  }

  async isSpeaking(): Promise<boolean> {
    return false; // playback state lives in the bridge; callers track their own queue
  }
}
