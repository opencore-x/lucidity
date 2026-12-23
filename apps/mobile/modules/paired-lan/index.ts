import { requireOptionalNativeModule } from 'expo';
import { pairedLanOwner, type PairedLanSelectionNative } from './transport';

// Native pairing and device validation must precede rollout.
const installedLanReadsEnabled = false;

export function installedMobileLanOwner() {
  if (!installedLanReadsEnabled) return;
  const native = requireOptionalNativeModule<PairedLanSelectionNative>('PairedLanReads');
  if (native?.select) return pairedLanOwner(native);
}
