import { Platform } from 'react-native';
import type { VoiceModel } from './types';
import { PARAKEET_MODEL_ID } from './stt';

/**
 * The downloadable STT model catalog (#295). It ships in the app: the online manifest it used to
 * fetch was never hosted, so every launch paid a failed request before showing this same list.
 * Labels are outcome-based ("High accuracy — 500 MB"), never raw SKUs.
 *
 * NOTE ON `url` — it is empty for Parakeet, and that is not an oversight. The Whisper entries this
 * replaced were plain ggml files that `modelStore` downloaded itself; FluidAudio fetches and
 * verifies Parakeet's CoreML bundles internally, so there is no single URL to point at and no file
 * for us to manage. `lib/voice/parakeetModel.ts` answers "is it installed?" for this id instead.
 */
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

/**
 * Empty on Android, and that is the honest answer rather than a stub. Every entry here is an
 * iOS artifact (Parakeet's CoreML bundles), so a row for one is a Download button that spends
 * hundreds of megabytes of somebody's data on a file no Android engine can open. Android runs
 * the platform recognizer, which needs no catalog.
 */
export const VOICE_CATALOG: VoiceModel[] = Platform.OS === 'ios' ? DEFAULT_CATALOG : [];
