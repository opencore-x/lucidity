import type { TtsEngine } from '../types';
import { DeviceTts } from './deviceTts';

const device = new DeviceTts();

/**
 * Resolve the active TTS engine for a saved provider selection. Today only the free device
 * voice exists; `provider === 'elevenlabs'` will return an `ElevenLabsTts` once #293 lands
 * (gated on Pro + an API key). Everything upstream only sees `TtsEngine`.
 */
export function resolveTtsEngine(provider?: string | null): TtsEngine {
  return device;
}

export { device as deviceTts };
