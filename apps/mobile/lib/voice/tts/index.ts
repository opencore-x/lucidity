import type { TtsEngine } from '../types';
import { KokoroTts } from './kokoroTts';

const kokoro = new KokoroTts();

/**
 * The reply voice is on-device Kokoro-82M (#293) — the only TTS engine. The robotic Apple
 * (`expo-speech`) device voice was removed; ElevenLabs was never adopted. Until the Kokoro model
 * is downloaded/ready, `KokoroTts` stays silent rather than falling back to a lesser voice.
 * Everything upstream only sees `TtsEngine`.
 */
export function resolveTtsEngine(): TtsEngine {
  return kokoro;
}

export { kokoro as kokoroTts };
