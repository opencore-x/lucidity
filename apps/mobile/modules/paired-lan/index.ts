import { requireOptionalNativeModule } from 'expo';
import { bindPairedLanNative, type PairedLanNative } from './transport';

export function enrolledPairedLanTransport(identityHandle: string) {
  return bindPairedLanNative(requireOptionalNativeModule<PairedLanNative>('PairedLanReads'), identityHandle);
}
