import { NativeModule, requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import type { CaptureCredential } from '../../../lib/quickCapture/registration';

declare class QuickCaptureModule extends NativeModule {
  prepareAccount(userId: string, sessionId: string, apiURL: string): CaptureCredential;
  activateCredential(id: string, expiresAt: number): boolean;
  clearAccount(): CaptureCredential | null;
}

// Older native builds and Android keep working while the new binary rolls out.
export default Platform.OS === 'ios'
  ? requireOptionalNativeModule<QuickCaptureModule>('QuickCapture')
  : null;
