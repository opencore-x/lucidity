import { usePendingCodingActivityStore } from '@/stores/pendingCodingActivityStore';
import { disableCodingActivity } from '@/lib/codingActivity';
import * as React from 'react';
import { useAuth } from '@clerk/clerk-expo';
import { disableQuickCapture } from '@/lib/quickCapture';
import { disableReminderDelivery } from '@/lib/notifications';

/** Signs out after removing what this device holds for the account. */
export function useSignOut() {
  const { signOut } = useAuth();
  return React.useCallback(() => {
    disableQuickCapture();
    usePendingCodingActivityStore.getState().setTarget(null);
    void Promise.allSettled([disableCodingActivity(), disableReminderDelivery()]).finally(() => signOut());
  }, [signOut]);
}
