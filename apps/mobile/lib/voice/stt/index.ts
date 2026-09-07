import { Platform } from 'react-native';
import type { SttEngine } from '../types';
import { PlatformStt } from './platformStt';
import { ParakeetStt } from './parakeetStt';

// One shared platform engine instance — it holds only transient per-turn listeners, so it's
// safe to reuse across turns.
const platform = new PlatformStt();

// One shared Parakeet engine. Unlike the old per-model Whisper cache there is only ever one
// on-device model now, and the heavy CoreML context lives on the native side and is released
// by `dispose()` when voice mode closes.
const parakeet = new ParakeetStt();

/** The persisted selection value for the on-device engine. Kept as a string (rather than a
 *  boolean "advanced" flag) because `sttModelId` is already persisted that way and because a
 *  second tier — see the two-stage design on #351 — would slot in beside it.
 *
 *  The value still says "unified" after the engine moved to Parakeet EOU 120M, on purpose: this
 *  is a KEY, already written to every user's storage. Renaming it would silently resolve their
 *  saved selection to the platform recognizer, which looks like voice quietly breaking. */
export const PARAKEET_MODEL_ID = 'parakeet-unified';

/**
 * Resolve the active STT engine for a saved selection. `null`/unknown → the platform's own
 * recognizer (the free "Basic" tier: SFSpeechRecognizer on iOS, `android.speech.SpeechRecognizer`
 * on Android); {@link PARAKEET_MODEL_ID} → Parakeet EOU 120M.
 *
 * **Parakeet is iOS-only and always will be from this file.** `modules/parakeet-stt` declares
 * `"platforms": ["ios"]` and the recogniser under it is Swift and CoreML, so on Android the id
 * resolves to an engine whose `requireNativeModule` throws. That would degrade correctly
 * (`useVoiceInput` falls back when `isAvailable()` is false), but only after a wasted round trip,
 * and it would leave `tier` reading "Advanced" for an engine that never ran. Resolving it here
 * keeps the persisted id intact: someone who picked Parakeet on their iPhone still has
 * `sttModelId === 'parakeet-unified'` stored, and it means Parakeet again the moment they open
 * the app on iOS. A real Android Parakeet is tracked separately.
 *
 * Legacy `whisper-*` ids are deliberately NOT honoured. `whisper.rn` is gone, and its ggml
 * weights are a format Parakeet cannot read, so an old persisted selection resolves to the
 * platform recognizer rather than to a broken engine. Anyone who had Whisper selected lands on
 * Basic and can pick Parakeet in Settings — a visible downgrade beats a mic that silently does
 * nothing.
 */
export function resolveSttEngine(modelId?: string | null): SttEngine {
  if (Platform.OS !== 'ios') return platform;
  return modelId === PARAKEET_MODEL_ID ? parakeet : platform;
}

export { platform as platformStt, parakeet as parakeetStt };
