import { getRandomBytesAsync } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { DeviceInstallationProofSchema } from '@lucidity/shared';

const KEY = 'lucid.installation-proof';
let cached: string | undefined;
let pending: Promise<string | undefined> | undefined;

async function load() {
  try {
    const stored = await SecureStore.getItemAsync(KEY);
    if (stored !== null) return DeviceInstallationProofSchema.safeParse(stored).data;
    const proof = Array.from(await getRandomBytesAsync(32), byte => byte.toString(16).padStart(2, '0')).join('');
    await SecureStore.setItemAsync(KEY, proof, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
    return proof;
  } catch {
    return undefined;
  }
}

export async function getDeviceInstallationProof() {
  if (cached) return cached;
  pending ??= load().then(proof => { cached = proof; return proof; }).finally(() => { pending = undefined; });
  return pending;
}
