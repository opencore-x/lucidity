import * as FileSystem from 'expo-file-system/legacy';

/**
 * Delete the on-device Kokoro model files to reclaim disk (#293, "Remove" in Settings).
 *
 * react-native-executorch stores every downloaded model/voice/phonemizer asset under
 * `${documentDirectory}react-native-executorch/` (the fetcher's `RNEDirectory`). Kokoro is the
 * only executorch model this app uses (Parakeet STT rides on FluidAudio, which caches its CoreML
 * bundles under Application Support instead), so removing that whole directory reclaims the
 * ~300 MB. Pure JS via expo-file-system — no native
 * executorch import, and safe to run after the engine is unmounted (a loaded in-RAM context is
 * unaffected; re-enabling re-downloads because executorch keys on file existence).
 */
const RNE_DIR = `${FileSystem.documentDirectory}react-native-executorch/`;

export async function deleteKokoroModel(): Promise<void> {
  try {
    const info = await FileSystem.getInfoAsync(RNE_DIR);
    if (info.exists) await FileSystem.deleteAsync(RNE_DIR, { idempotent: true });
  } catch {
    // best-effort: if the delete fails the model just stays cached; the app still works
  }
}
