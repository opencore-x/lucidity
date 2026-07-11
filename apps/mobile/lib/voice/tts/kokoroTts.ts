import type { TtsEngine, TtsSpeakOptions } from '../types';
import { kokoroBridge } from './kokoroBridge';
import { DeviceTts } from './deviceTts';

/**
 * On-device Kokoro-82M TTS (#293) — the free "premium voice" tier. Reads the imperative handle
 * published by `<KokoroProvider>`/`KokoroInner` and speaks each sentence by running executorch
 * inference → playing the waveform via react-native-audio-api. $0, fully offline, Apache-2.0.
 *
 * Imports NO native code itself (only the bridge + the device engine), so it's safe to construct
 * at app start. Until the model finishes downloading/loading — or if the native module isn't in
 * the binary yet — it delegates to the free device voice, so replies are always spoken and Kokoro
 * simply upgrades the voice once ready.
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
  private readonly fallback = new DeviceTts();
  private cancelled = false;

  async isAvailable(): Promise<boolean> {
    // The device fallback is always available, so voice never hard-fails on this engine.
    return true;
  }

  async speak(text: string, opts?: TtsSpeakOptions): Promise<void> {
    const handle = kokoroBridge.getHandle();
    if (!handle || !handle.isReady()) {
      // Not downloaded/loaded yet (or native not linked) → speak with the free device voice.
      return this.fallback.speak(text, opts);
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
    } catch {
      // Inference/playback failed — fall back so the reply is still heard.
      return this.fallback.speak(text, opts);
    }
  }

  async stop(): Promise<void> {
    this.cancelled = true;
    kokoroBridge.getHandle()?.stopPlayback();
    await this.fallback.stop();
  }

  async isSpeaking(): Promise<boolean> {
    return this.fallback.isSpeaking();
  }
}
