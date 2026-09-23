import QuickCapture from '../../modules/quick-capture/src/QuickCaptureModule';
import { QuickCaptureRegistration } from './registration';
import { watchCaptureRegistration } from './watch';

export const quickCaptureRegistration = QuickCapture
  ? new QuickCaptureRegistration({
      native: QuickCapture,
      async register(credential, account, signal) {
        const token = await account.getToken();
        if (!token || signal.aborted) throw new Error('Sign-in unavailable');
        const response = await fetch(`${credential.apiURL}/api/quick-capture/credential`, {
          method: 'PUT',
          signal,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ id: credential.id, token: credential.token }),
        });
        if (!response.ok) throw new Error('Shortcut registration unavailable');
        return response.json();
      },
      async revoke(credential) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        try {
          await fetch(`${credential.apiURL}/api/quick-capture/credential`, {
            method: 'DELETE',
            signal: controller.signal,
            headers: { Authorization: `Bearer ${credential.token}` },
          });
        } finally {
          clearTimeout(timeout);
        }
      },
    })
  : null;

export function disableQuickCapture() {
  // Clerk sign-out must still happen if local Keychain cleanup fails. The API
  // checks the Clerk session on every capture and rejects a revoked session.
  try {
    quickCaptureRegistration?.disable();
  } catch {
    /* remote sign-out still revokes access */
  }
  try {
    watchCaptureRegistration?.disable();
  } catch {
    /* Session revocation still applies. */
  }
}
