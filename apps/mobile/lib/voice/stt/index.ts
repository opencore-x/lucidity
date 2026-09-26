import { Platform } from 'react-native';
import type { SttEngine } from '../types';
import { PlatformStt } from './platformStt';
import { ParakeetStt } from './parakeetStt';
import { AndroidParakeetStt, ANDROID_PARAKEET_MODEL_ID } from './androidParakeetStt';

// One shared platform engine instance — it holds only transient per-turn listeners, so it's
// safe to reuse across turns.
const platform = new PlatformStt();

// One shared Parakeet engine. Unlike the old per-model Whisper cache there is only ever one
// on-device model now, and the heavy CoreML context lives on the native side and is released
// by `dispose()` when voice mode closes.
const parakeet = new ParakeetStt();
const androidParakeet = new AndroidParakeetStt();

/** The persisted selection value for the on-device engine. Kept as a string (rather than a
 *  boolean "advanced" flag) because `sttModelId` is already persisted that way and because a
 *  second tier — see the two-stage design on #351 — would slot in beside it.
 *
 *  The value still says "unified" after the engine moved to Parakeet EOU 120M, on purpose: this
 *  is a KEY, already written to every user's storage. Renaming it would silently resolve their
 *  saved selection to the platform recognizer, which looks like voice quietly breaking. */
export const PARAKEET_MODEL_ID = 'parakeet-unified';

/** Platform defaults remain available. Each on-device runtime has its own persisted selection. */
export function resolveSttEngine(modelId?: string | null): SttEngine {
  if (Platform.OS === 'android' && modelId === ANDROID_PARAKEET_MODEL_ID) return androidParakeet;
  if (Platform.OS !== 'ios') return platform;
  return modelId === PARAKEET_MODEL_ID ? parakeet : platform;
}

export { platform as platformStt, parakeet as parakeetStt };
export { androidParakeet as androidParakeetStt, ANDROID_PARAKEET_MODEL_ID };
