import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import type { PairedLanKeys } from '../../lib/pairedLanEnrollmentOwner';
import { eligiblePairedLanKeys, eligiblePairedLanOwner, type PairedLanSelectionNative } from './transport';

// Native pairing and device validation must precede rollout.
export const installedLanReadsEnabled: boolean = false;
export const installedLanWritesEnabled: boolean = false;

const installedNative = () => requireOptionalNativeModule<PairedLanSelectionNative>('PairedLanReads');

export function installedMobileLanOwner() {
  return eligiblePairedLanOwner(installedLanReadsEnabled, Platform.OS, Platform.Version, installedNative);
}

export function installedMobileLanWriteOwner() {
  return eligiblePairedLanOwner(installedLanWritesEnabled, Platform.OS, Platform.Version, () => {
    const native = installedNative();
    return native?.supportsWrites?.() ? native : null;
  });
}

export function installedPairedLanKeys() {
  return eligiblePairedLanKeys(installedLanReadsEnabled || !!installedMobileLanWriteOwner(), Platform.OS, Platform.Version,
    () => requireOptionalNativeModule<PairedLanKeys>('PairedLanReads'));
}
