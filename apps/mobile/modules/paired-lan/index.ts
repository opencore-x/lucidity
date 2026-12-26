import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import type { PairedLanKeys } from '../../lib/pairedLanEnrollmentOwner';
import { eligiblePairedLanOwner, type PairedLanSelectionNative } from './transport';

// Native pairing and device validation must precede rollout.
export const installedLanReadsEnabled: boolean = false;

export function installedMobileLanOwner() {
  return eligiblePairedLanOwner(installedLanReadsEnabled, Platform.OS, Platform.Version,
    () => requireOptionalNativeModule<PairedLanSelectionNative>('PairedLanReads'));
}

/** Only the iOS module can hold keys and apply an enrollment so far. */
export function installedPairedLanKeys() {
  if (!installedLanReadsEnabled || Platform.OS !== 'ios') return;
  const native = requireOptionalNativeModule<PairedLanKeys>('PairedLanReads');
  if (typeof native?.applyEnrollment === 'function') return native;
}
