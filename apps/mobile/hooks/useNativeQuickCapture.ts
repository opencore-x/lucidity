import { useLayoutEffect, useEffect } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '@clerk/clerk-expo';
import { useQueryClient } from '@tanstack/react-query';
import { getApiUrl } from '@/api/client';
import { quickCaptureRegistration } from '@/lib/quickCapture';
import { watchCaptureRegistration } from '@/lib/quickCapture/watch';

export function useNativeQuickCapture() {
  const { isLoaded, isSignedIn, userId, sessionId, getToken } = useAuth();
  const client = useQueryClient();
  useLayoutEffect(() => {
    if (!isLoaded) return;
    for (const registration of [quickCaptureRegistration, watchCaptureRegistration]) {
      if (!registration) continue;
      try {
        registration.setAccount(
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
    }
  }, [isLoaded, isSignedIn, userId, sessionId, getToken]);
  useEffect(() => {
    const registrations = [quickCaptureRegistration, watchCaptureRegistration].filter(
      (r) => r !== null
    );
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        for (const registration of registrations) void registration.refresh();
        // Native capture bypasses React Query. Reconcile the Inbox on return.
        void client.invalidateQueries({ queryKey: ['tasks'] });
      }
    });
    return () => {
      listener.remove();
      for (const registration of registrations) registration.suspend();
    };
  }, [client]);
}
