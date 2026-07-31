import type { VoiceModel } from './types';
import { PARAKEET_MODEL_ID } from './stt';

/**
 * The downloadable STT model catalog (#295). Fetched at runtime from a versioned manifest so a
 * better model can appear WITHOUT an app release — the app ships knowing nothing but the manifest
 * URL and a bundled fallback. Labels are outcome-based ("High accuracy — 500 MB"), never raw SKUs.
 *
 * NOTE ON `url` — it is empty for Parakeet, and that is not an oversight. The Whisper entries this
 * replaced were plain ggml files that `modelStore` downloaded itself; FluidAudio fetches and
 * verifies Parakeet's CoreML bundles internally, so there is no single URL to point at and no file
 * for us to manage. `lib/voice/parakeetModel.ts` answers "is it installed?" for this id instead.
 */
const MANIFEST_URL = 'https://models.lucidity.my/stt/catalog.json';

export const DEFAULT_CATALOG: VoiceModel[] = [
  {
    id: PARAKEET_MODEL_ID,
    label: 'High accuracy — 450 MB',
    // Parakeet EOU 120M, one chunk tier's bundle. FluidAudio's download filter admits any `.bin`
    // under the tier directory, which drags in the uncompiled `.mlpackage` beside the `.mlmodelc`
    // CoreML actually loads — so ~450 MB crosses the wire and about half of it is deleted right
    // after the load (see `pruneUncompiledDuplicates`). This is the number to show the user, since
    // it's what they wait for.
    sizeBytes: 450_000_000,
    url: '',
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
