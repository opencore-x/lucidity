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
  if (!native) throw new Error('Parakeet voice needs a native rebuild.');

  const sub = native.addListener('onDownloadProgress', ({ progress }) => onProgress(progress));
  try {
    await native.prepare();
    await ensureDir();
    await FileSystem.writeAsStringAsync(MARKER, new Date().toISOString());
    onProgress(1);
  } catch (e) {
    // The native side has already worked out whether refetching can help by comparing the
    // encoder's on-disk size to its expected size. Carry that verdict up rather than letting the
    // UI guess — offering "try again" for a model this device simply can't run is a dead loop.
    const code = (e as { code?: string })?.code;
    if (code === 'ERR_MODEL_INCOMPLETE' || code === 'ERR_MODEL_UNUSABLE') {
      const err = new Error((e as Error).message) as ParakeetInstallError;
      err.repairable = code === 'ERR_MODEL_INCOMPLETE';
      throw err;
    }
    throw e;
  } finally {
    sub.remove();
  }
}

/** A `prepare()` failure the user can act on. */
export type ParakeetInstallError = Error & {
  /** True when the bytes on disk are incomplete, so deleting and refetching can actually fix it. */
  repairable: boolean;
};

export function isParakeetInstallError(e: unknown): e is ParakeetInstallError {
  return e instanceof Error && 'repairable' in e;
}

/**
 * Forget the model: unload it, delete FluidAudio's downloaded bundles, and clear our marker.
 *
 * Deleting the bytes is not optional housekeeping — FluidAudio's cache check is existence-only,
 * so it will never refetch a file it can see. A download cut off midway therefore leaves a
 * half-written bundle that fails to load on every subsequent attempt, and no amount of retrying
 * clears it. Before this deleted anything, the only escape was reinstalling the app.
 */
export async function removeParakeet(): Promise<void> {
  try {
    const mod = await import('@/modules/parakeet-stt');
    // Null when not linked into this binary: nothing loaded to release.
    await mod.default?.clearModelCache();
  } catch {
    // The marker goes either way.
  }
  await FileSystem.deleteAsync(MARKER, { idempotent: true });
}
