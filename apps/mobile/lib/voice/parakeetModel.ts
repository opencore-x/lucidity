import * as FileSystem from 'expo-file-system/legacy';

/**
 * Install-state for the Parakeet model, which — unlike the ggml Whisper files `modelStore`
 * managed — we do not download ourselves. FluidAudio fetches its CoreML bundles into its own
 * Application Support directory, verifies them, and reloads them from cache on later launches.
 *
 * So "installed" can't be a file-size check the way it was for Whisper. Instead we drop a marker
 * once `prepare()` has completed successfully, purely so Settings can render "Installed" without
 * having to reach into FluidAudio's private cache layout (a path we don't own and that has
 * already changed shape once between versions).
 *
 * A stale marker is harmless in the direction that matters: if the OS evicts the cache, the next
 * `prepare()` silently re-downloads, which is what we'd want regardless. The marker only ever
 * affects a label.
 */
const MARKER_DIR = `${FileSystem.documentDirectory}voice-models/`;
const MARKER = `${MARKER_DIR}parakeet-unified.installed`;

async function ensureDir(): Promise<void> {
  const info = await FileSystem.getInfoAsync(MARKER_DIR);
  if (!info.exists) await FileSystem.makeDirectoryAsync(MARKER_DIR, { intermediates: true });
}

export async function isParakeetInstalled(): Promise<boolean> {
  const info = await FileSystem.getInfoAsync(MARKER);
  return info.exists;
}

/**
 * Download + load the model, reporting 0..1 progress. Resolves once it's ready to transcribe.
 * Safe to call when already installed — it becomes a load from cache.
 */
export async function installParakeet(onProgress: (fraction: number) => void): Promise<void> {
  const mod = await import('@/modules/parakeet-stt');
  const native = mod.default;

  const sub = native.addListener('onDownloadProgress', ({ progress }) => onProgress(progress));
  try {
    await native.prepare();
    await ensureDir();
    await FileSystem.writeAsStringAsync(MARKER, new Date().toISOString());
    onProgress(1);
  } finally {
    sub.remove();
  }
}

/**
 * Forget the model. This only unloads it and clears our marker — FluidAudio owns the bytes on
 * disk, so reclaiming them isn't ours to do from here. Called when the user picks a different
 * engine in Settings.
 */
export async function removeParakeet(): Promise<void> {
  try {
    const mod = await import('@/modules/parakeet-stt');
    await mod.default.dispose();
  } catch {
    // not linked into this binary — nothing loaded to release
  }
  await FileSystem.deleteAsync(MARKER, { idempotent: true });
}
