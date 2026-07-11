import * as Speech from 'expo-speech';
import type { TtsEngine, TtsSpeakOptions } from '../types';

/**
 * The default TTS engine (#291): Apple's on-device voices via `expo-speech`. Free, offline,
 * no key. Quality is "system Siri voice", not ElevenLabs — the ElevenLabs Flash engine (#293)
 * slots in behind this same interface for the Pro tier.
 */
export class DeviceTts implements TtsEngine {
  readonly id = 'device';
  readonly label = 'Device voice (free)';

  async isAvailable(): Promise<boolean> {
    return true; // expo-speech is always present on iOS/Android
  }

  async speak(text: string, opts?: TtsSpeakOptions): Promise<void> {
    Speech.speak(text, {
      rate: opts?.rate,
      voice: opts?.voice,
      onDone: opts?.onDone,
      // A stop() mid-utterance should still advance the caller's queue, so treat it as done.
      onStopped: opts?.onDone,
      onError: (e) => opts?.onError?.(e instanceof Error ? e.message : String(e)),
    });
  }

  async stop(): Promise<void> {
    try {
      await Speech.stop();
    } catch {
      // nothing speaking
    }
  }

  async isSpeaking(): Promise<boolean> {
    try {
      return await Speech.isSpeakingAsync();
    } catch {
      return false;
    }
  }
}
