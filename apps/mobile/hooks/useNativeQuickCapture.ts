import { useLayoutEffect, useEffect } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '@clerk/clerk-expo';
import { useQueryClient } from '@tanstack/react-query';
import { getApiUrl } from '@/api/client';
import { quickCaptureRegistration } from '@/lib/quickCapture';

export function useNativeQuickCapture() {
  const { isLoaded, isSignedIn, userId, sessionId, getToken } = useAuth();
  const client = useQueryClient();
  useLayoutEffect(() => {
    if (!isLoaded || !quickCaptureRegistration) return;
    try {
      quickCaptureRegistration.setAccount(
        isSignedIn && userId && sessionId
          ? {
              userId,
              sessionId,
              getToken,
              apiURL: getApiUrl().replace(/\/$/, ''),
            }
          : null
      );
    } catch {
      /* Native action reports setup unavailable; never block normal sign-in. */
    }
  }, [isLoaded, isSignedIn, userId, sessionId, getToken]);
  useEffect(() => {
    const registration = quickCaptureRegistration;
    if (!registration) return;
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void registration.refresh();
        // Native capture bypasses React Query. Reconcile the Inbox on return.
        void client.invalidateQueries({ queryKey: ['tasks'] });
      }
    });
    return () => {
      listener.remove();
      registration.suspend();
    };
  }, [client]);
}
