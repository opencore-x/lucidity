import type { SttEngine } from '../types';
import { AppleStt } from './appleStt';

// One shared Apple engine instance — it holds only transient per-turn listeners, so it's
// safe to reuse across turns.
const apple = new AppleStt();

/**
 * Resolve the active STT engine for a given saved selection. `modelId` names a downloaded
 * on-device Whisper model (v2, #296); null/undefined → the Apple on-device default.
 *
 * v2 hook (#296): when `modelId` names an installed model from the catalog (#295), return a
 * `new WhisperStt(modelPath)` here instead. The rest of the app only ever sees `SttEngine`.
 */
export function resolveSttEngine(modelId?: string | null): SttEngine {
  return apple;
}

export { apple as appleStt };
