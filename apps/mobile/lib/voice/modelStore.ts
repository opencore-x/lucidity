import * as FileSystem from 'expo-file-system/legacy';
import type { VoiceModel } from './types';

/**
 * On-device storage + download manager for STT models (#295).
 *
 * Models live under the app's Documents dir (NOT Caches — a deliberately-downloaded 500 MB
 * model must never be evicted under storage pressure). Downloads are resumable (survive
 * backgrounding / a wifi drop) and report progress.
 *
 * KNOWN FOLLOW-UPS (need native, can't be done in JS here):
 *  - exclude-from-backup: set NSURLIsExcludedFromBackupKey on MODELS_DIR so iCloud doesn't
 *    back up gigabytes (and App Review doesn't flag it). Needs a tiny config plugin.
 *  - sha256 verify: hashing a 500 MB file in JS is infeasible; we size-check now and leave
 *    real hashing to a native step. `VoiceModel.sha256` is carried through the manifest ready
 *    for it.
 */

const MODELS_DIR = `${FileSystem.documentDirectory}voice-models/`;
/** A real model is hundreds of MB; anything smaller is a failed/partial download. */
const MIN_VALID_BYTES = 50 * 1024 * 1024;

function localPathFor(id: string): string {
  return `${MODELS_DIR}${id}.bin`;
}

async function ensureDir(): Promise<void> {
  const info = await FileSystem.getInfoAsync(MODELS_DIR);
  if (!info.exists) await FileSystem.makeDirectoryAsync(MODELS_DIR, { intermediates: true });
}

/** The on-disk path a downloaded model resolves to — handed to the Whisper engine (#296). */
export function modelPath(id: string): string {
  return localPathFor(id);
}

/** Installed = the file exists and is plausibly a whole model (size floor). */
export async function isInstalled(id: string): Promise<boolean> {
  const info = await FileSystem.getInfoAsync(localPathFor(id));
  return info.exists && !info.isDirectory && (info.size ?? 0) > MIN_VALID_BYTES;
}

/** Which of `ids` are installed right now. */
export async function installedIds(ids: string[]): Promise<Set<string>> {
  const flags = await Promise.all(ids.map((id) => isInstalled(id)));
  return new Set(ids.filter((_, i) => flags[i]));
}

export interface DownloadController {
  /** Resolves when the model is fully downloaded + size-verified; rejects on failure/cancel. */
  promise: Promise<void>;
  /** Cancel and delete the partial file. */
  cancel: () => Promise<void>;
}

/**
 * Start (or resume) downloading `model`. `onProgress` gets a 0..1 fraction. One model at a
 * time is the intended UX (the picker offers to replace) — this doesn't enforce it, the hook
 * does. A failed size-check deletes the file so a corrupt partial never looks installed.
 */
export function startDownload(model: VoiceModel, onProgress: (fraction: number) => void): DownloadController {
  const dest = localPathFor(model.id);
  const resumable = FileSystem.createDownloadResumable(model.url, dest, {}, (p) => {
    const total = p.totalBytesExpectedToWrite > 0 ? p.totalBytesExpectedToWrite : model.sizeBytes;
    onProgress(total > 0 ? Math.min(1, p.totalBytesWritten / total) : 0);
  });

  const promise = (async () => {
    await ensureDir();
    const res = await resumable.downloadAsync();
    if (!res) throw new Error('Download was interrupted');
    const info = await FileSystem.getInfoAsync(res.uri);
    if (!info.exists || (info.size ?? 0) < MIN_VALID_BYTES) {
      await FileSystem.deleteAsync(res.uri, { idempotent: true });
      throw new Error('Downloaded file failed its size check');
    }
    // TODO(native): verify model.sha256 here once a native file-hash step exists.
  })();

  return {
    promise,
    cancel: async () => {
      try {
        await resumable.cancelAsync();
      } catch {
        // already stopped
      }
      await FileSystem.deleteAsync(dest, { idempotent: true });
    },
  };
}

/** Delete a downloaded model and reclaim the space. */
export async function removeModel(id: string): Promise<void> {
  await FileSystem.deleteAsync(localPathFor(id), { idempotent: true });
}
