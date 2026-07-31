import type { SttEngine } from '../types';
import { AppleStt } from './appleStt';
import { ParakeetStt } from './parakeetStt';

// One shared Apple engine instance — it holds only transient per-turn listeners, so it's
// safe to reuse across turns.
const apple = new AppleStt();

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
 *  saved selection to Apple's recognizer, which looks like voice quietly breaking. */
export const PARAKEET_MODEL_ID = 'parakeet-unified';

/**
 * Resolve the active STT engine for a saved selection. `null`/unknown → Apple's on-device
 * recognizer (the free "Basic" tier); {@link PARAKEET_MODEL_ID} → Parakeet EOU 120M.
 *
 * Legacy `whisper-*` ids are deliberately NOT honoured. `whisper.rn` is gone, and its ggml
 * weights are a format Parakeet cannot read, so an old persisted selection resolves to Apple
 * rather than to a broken engine. Anyone who had Whisper selected lands on Basic and can pick
 * Parakeet in Settings — a visible downgrade beats a mic that silently does nothing.
 */
export function resolveSttEngine(modelId?: string | null): SttEngine {
  return modelId === PARAKEET_MODEL_ID ? parakeet : apple;
}

export { apple as appleStt, parakeet as parakeetStt };
