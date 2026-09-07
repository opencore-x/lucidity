import type { TtsEngine, TtsSpeakOptions } from '../types';

/**
 * The platform's own text-to-speech, via `expo-speech`. On Android that is
 * `android.speech.tts.TextToSpeech` (Google's engine on nearly every phone, Samsung's on some)
 * and it is the reply voice there. Free, offline once the voice data is installed, no key.
 *
 * This engine was deleted in `d9ee69a3` when Kokoro became the only reply voice on iOS, and it is
 * back unchanged in shape because Android has no Kokoro: `KokoroInner` mounts
 * `react-native-executorch`, and enabling it there left the Settings row on "Preparing…" forever
 * with no error and no voice. A robotic reply that arrives beats a natural one that does not.
 *
 * There is no {@link TtsEngine.synthesize} on purpose. The split exists to hide Kokoro's
 * per-sentence model inference; this engine speaks as soon as it is asked, so `speaker.ts` and
 * `useSpeakReply` drive it sequentially through `speak()` and both already have that path.
 *
 * `expo-speech` is loaded LAZILY (dynamic import) so this file, pulled in at app start by the
 * engine registry, never touches native code at load. Eagerly importing a native module that
 * isn't linked into the running binary crashes the screen with `new NativeEventEmitter(null)`.
 */
type SpeechLib = typeof import('expo-speech');
async function getSpeech(): Promise<SpeechLib> {
  return import('expo-speech');
}

/**
 * Our rate is 0..1 with ~0.5 as natural (Settings slow/normal/fast = 0.4/0.5/0.6). `expo-speech`
 * is 1.0-is-normal on BOTH platforms (Android hands it straight to `TextToSpeech.setSpeechRate`,
 * iOS multiplies `AVSpeechUtteranceDefaultSpeechRate` by it), so passing our value through would
 * speak every reply at half speed and read as a broken engine rather than a setting.
 *
 * Same curve as `kokoroTts`'s `rateToSpeed`, deliberately: 0.5→1.0, 0.4→~0.85, 0.6→~1.15, so the
 * three Settings options mean the same thing whichever voice is live.
 */
function rateToSpeed(rate?: number): number {
  if (rate == null) return 1.0;
  return Math.max(0.5, Math.min(2.0, 1.0 + (rate - 0.5) * 1.5));
}

export class DeviceTts implements TtsEngine {
  readonly id = 'device';
  readonly label = 'Device voice';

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
        rate: rateToSpeed(opts?.rate),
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
