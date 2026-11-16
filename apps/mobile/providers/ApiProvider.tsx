import { DeviceRegistration } from '@/components/DeviceRegistration';
import * as React from 'react';
import { useAuth } from '@clerk/clerk-expo';
import { AccountSessionProvider } from '@/lib/auth/AccountSessionProvider';
import { resetAccountUi } from '@/lib/auth/resetAccountUi';
import { TaskSyncProvider } from '@/lib/local-sync/TaskSyncProvider';

export function ApiProvider({ children }: { children: React.ReactNode }) {
  const { getToken, isLoaded, userId, sessionId } = useAuth();
  if (!isLoaded) return null;

  // Remount the entire query consumer tree before another account can render.
  // An effect clearing selected keys is too late and misses sensitive queries.
  return (
    <AccountSessionProvider
      sessionKey={JSON.stringify([userId, sessionId])}
      getToken={getToken}
      resetUi={resetAccountUi}>
      <TaskSyncProvider accountId={userId}>{userId && <DeviceRegistration />}{children}</TaskSyncProvider>
    </AccountSessionProvider>
  );
}
