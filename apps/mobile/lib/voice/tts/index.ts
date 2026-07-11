import type { TtsEngine } from '../types';
import { DeviceTts } from './deviceTts';
import { KokoroTts } from './kokoroTts';

const device = new DeviceTts();
const kokoro = new KokoroTts();

/**
 * Resolve the active TTS engine for a saved provider selection:
 *  - `'kokoro'` → on-device Kokoro-82M (#293), the free premium voice (falls back to the device
 *    voice until its model is downloaded / while the native module isn't rebuilt in).
 *  - anything else → the free device voice (`expo-speech`).
 * ElevenLabs was dropped from #293 (see the task) — cloud metering fought the budget-app goal.
 * Everything upstream only sees `TtsEngine`.
 */
export function resolveTtsEngine(provider?: string | null): TtsEngine {
  return provider === 'kokoro' ? kokoro : device;
}

export { device as deviceTts, kokoro as kokoroTts };
