import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import { eligiblePairedLanOwner, type PairedLanSelectionNative } from './transport';

// Native pairing and device validation must precede rollout.
const installedLanReadsEnabled = false;

export function installedMobileLanOwner() {
  return eligiblePairedLanOwner(installedLanReadsEnabled, Platform.OS, Platform.Version,
    () => requireOptionalNativeModule<PairedLanSelectionNative>('PairedLanReads'));
}
