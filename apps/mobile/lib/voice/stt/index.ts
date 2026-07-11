import type { SttEngine } from '../types';
import { AppleStt } from './appleStt';
import { WhisperStt } from './whisperStt';

// One shared Apple engine instance — it holds only transient per-turn listeners, so it's
// safe to reuse across turns.
const apple = new AppleStt();

// One WhisperStt per model id, cached so the (expensive) model context isn't re-initialised on
// every turn. `isAvailable()` still gates on the model file existing, and `dispose()` frees the
// context when voice mode closes.
const whisperByModel: Record<string, WhisperStt> = {};

/**
 * Resolve the active STT engine for a saved selection. `modelId` names a downloaded on-device
 * Whisper model (#295/#296); null/undefined → the Apple on-device default.
 */
export function resolveSttEngine(modelId?: string | null): SttEngine {
  if (modelId) return (whisperByModel[modelId] ??= new WhisperStt(modelId));
  return apple;
}

export { apple as appleStt };
