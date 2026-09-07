import { Platform } from 'react-native';
import type { TtsEngine } from '../types';
import { KokoroTts } from './kokoroTts';
import { DeviceTts } from './deviceTts';

const kokoro = new KokoroTts();
const device = new DeviceTts();

/**
 * The reply voice.
 *
 * iOS: on-device Kokoro-82M (#293). The robotic Apple (`expo-speech`) device voice was removed
 * there; ElevenLabs was never adopted. Until the Kokoro model is downloaded/ready, `KokoroTts`
 * stays silent rather than falling back to a lesser voice.
 *
 * Android: the platform's own TTS, through `expo-speech`. Not a preference: Kokoro is not
 * reachable there. `KokoroInner` mounts `react-native-executorch`, whose Kokoro path has never
 * run on this app's Android build; enabling it left Settings on "Preparing…" indefinitely while
 * a ~300 MB download sat behind it, so Android gets the voice that works and no Kokoro controls
 * at all. If executorch's Kokoro is ever verified on an Android device, this branch is the one
 * line that changes.
 *
 * Everything upstream only sees `TtsEngine`.
 */
export function resolveTtsEngine(): TtsEngine {
  return Platform.OS === 'ios' ? kokoro : device;
}

export { kokoro as kokoroTts, device as deviceTts };
