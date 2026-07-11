import type { VoiceModel } from './types';

/**
 * The downloadable STT model catalog (#295). Fetched at runtime from a versioned manifest so
 * new/better models (large-v3-turbo, distil, …) appear WITHOUT an app release — the app ships
 * knowing nothing but the manifest URL and a bundled fallback. Labels are outcome-based
 * ("Balanced — 466 MB"), never raw SKUs.
 */

/** Production manifest, served from our own bucket for control + cheap egress. When it isn't
 *  reachable (offline, not yet deployed) we fall back to {@link DEFAULT_CATALOG}. */
const MANIFEST_URL = 'https://models.lucidity.my/whisper/catalog.json';

/**
 * Bundled fallback. URLs point at the canonical ggml weights on Hugging Face so downloads
 * resolve before our R2 mirror is stood up — production should repoint these at
 * models.lucidity.my. `sha256` is left blank here; integrity is size-checked on download and
 * full hashing is a native follow-up (hashing a 500 MB file in JS is infeasible).
 */
export const DEFAULT_CATALOG: VoiceModel[] = [
  {
    id: 'whisper-small',
    label: 'Balanced — 466 MB',
    sizeBytes: 487_000_000,
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin',
    sha256: '',
    qualityTier: 'balanced',
  },
  {
    id: 'whisper-medium',
    label: 'High accuracy — 1.5 GB',
    sizeBytes: 1_533_000_000,
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-medium.bin',
    sha256: '',
    qualityTier: 'high',
    minDeviceClass: 'A15',
  },
];

/** Fetch the live catalog, falling back to the bundled default on any failure. */
export async function fetchCatalog(): Promise<VoiceModel[]> {
  try {
    const res = await fetch(MANIFEST_URL, { headers: { accept: 'application/json' } });
    if (res.ok) {
      const data = (await res.json()) as { models?: VoiceModel[] };
      if (Array.isArray(data.models) && data.models.length) return data.models;
    }
  } catch {
    // offline / not deployed yet → bundled default
  }
  return DEFAULT_CATALOG;
}
