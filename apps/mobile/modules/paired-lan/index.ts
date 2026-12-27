import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import type { PairedLanKeys } from '../../lib/pairedLanEnrollmentOwner';
import { eligiblePairedLanKeys, eligiblePairedLanOwner, type PairedLanSelectionNative } from './transport';

// Native pairing and device validation must precede rollout.
export const installedLanReadsEnabled: boolean = false;

export function installedMobileLanOwner() {
  return eligiblePairedLanOwner(installedLanReadsEnabled, Platform.OS, Platform.Version,
    () => requireOptionalNativeModule<PairedLanSelectionNative>('PairedLanReads'));
}

export function installedPairedLanKeys() {
  return eligiblePairedLanKeys(installedLanReadsEnabled, Platform.OS, Platform.Version,
    () => requireOptionalNativeModule<PairedLanKeys>('PairedLanReads'));
}
