import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import { getDeviceId } from '../deviceId';
import { QuickCaptureRegistration, type CaptureNative } from './registration';

const native =
  Platform.OS === 'ios' ? requireOptionalNativeModule<CaptureNative>('WatchCapture') : null;
export const watchCaptureRegistration = native
  ? new QuickCaptureRegistration({
      native,
      async register(credential, account, signal) {
        const [token, phoneDeviceId] = await Promise.all([account.getToken(), getDeviceId()]);
        if (!token || signal.aborted) throw new Error('Sign-in unavailable');
        const response = await fetch(`${credential.apiURL}/api/watch/credential`, {
          method: 'PUT',
          signal,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ id: credential.id, token: credential.token, phoneDeviceId }),
        });
        if (!response.ok) throw new Error('Watch registration unavailable');
        return response.json();
      },
      async revoke(credential) {
        await fetch(`${credential.apiURL}/api/watch/credential`, {
          method: 'DELETE',
          signal: AbortSignal.timeout(8000),
          headers: { Authorization: `Bearer ${credential.token}` },
        });
      },
    })
  : null;
