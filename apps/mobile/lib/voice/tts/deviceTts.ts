import type { TtsEngine, TtsSpeakOptions } from '../types';

/**
 * The default TTS engine (#291): Apple's on-device voices via `expo-speech`. Free, offline,
 * no key. The ElevenLabs Flash engine (#293) slots in behind this same interface for Pro.
 *
 * `expo-speech` is loaded LAZILY (dynamic import) so this file — pulled in at app start by the
 * engine registry — never touches native code at load. Eagerly importing a native module that
 * isn't linked into the running binary crashes the screen with `new NativeEventEmitter(null)`.
 */
type SpeechLib = typeof import('expo-speech');
async function getSpeech(): Promise<SpeechLib> {
  return import('expo-speech');
}

export class DeviceTts implements TtsEngine {
  readonly id = 'device';
  readonly label = 'Device voice (free)';

  async isAvailable(): Promise<boolean> {
    try {
      await getSpeech();
      return true;
    } catch {
      return false; // module not linked (needs a native rebuild)
    }
  }

  async speak(text: string, opts?: TtsSpeakOptions): Promise<void> {
    try {
      const Speech = await getSpeech();
      Speech.speak(text, {
        rate: opts?.rate,
        voice: opts?.voice,
        onDone: opts?.onDone,
        // A stop() mid-utterance should still advance the caller's queue, so treat it as done.
        onStopped: opts?.onDone,
        onError: (e) => opts?.onError?.(e instanceof Error ? e.message : String(e)),
      });
    } catch (e) {
      opts?.onError?.(e instanceof Error ? e.message : 'text-to-speech unavailable');
    }
  }

  async stop(): Promise<void> {
    try {
      await (await getSpeech()).stop();
    } catch {
      // nothing speaking / not linked
    }
  }

  async isSpeaking(): Promise<boolean> {
    try {
      return await (await getSpeech()).isSpeakingAsync();
    } catch {
      return false;
    }
  }
}
