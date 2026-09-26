import { Platform } from 'react-native';
import { useEnvStore } from '@/stores/envStore';
import { kokoroBridge } from './kokoroBridge';
import type { TtsEngine } from '../types';
import { KokoroTts } from './kokoroTts';
import { DeviceTts } from './deviceTts';

const kokoro = new KokoroTts();
const device = new DeviceTts();

/** iOS keeps its existing Kokoro policy. Android uses the system voice until local Kokoro is ready. */
export function resolveTtsEngine(): TtsEngine {
  if (Platform.OS === 'ios') return kokoro;
  return useEnvStore.getState().androidKokoroEnabled && kokoroBridge.getStatus().isReady
    ? kokoro
    : device;
}

export { kokoro as kokoroTts, device as deviceTts };

export async function stopTtsEngines(): Promise<void> {
  if (Platform.OS === 'android') await Promise.all([kokoro.stop(), device.stop()]);
  else await resolveTtsEngine().stop();
}
