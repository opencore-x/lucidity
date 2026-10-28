import * as React from 'react';
import { AppState } from 'react-native';
import { useAuth } from '@clerk/clerk-expo';
import { ROOM_API_URL } from '@/stores/envStore';
import { getDeviceId } from '@/lib/deviceId';
import { COMPUTER_RELEASE_ID } from '@/lib/computer-release';
import { ComputerUpdateClient, EMPTY_UPDATE_SNAPSHOT, type ComputerUpdateSnapshot } from '@/lib/computer-update-client';

const UpdateContext = React.createContext<ComputerUpdateSnapshot>(EMPTY_UPDATE_SNAPSHOT);
export function ComputerUpdateProvider({ children }: { children: React.ReactNode }) {
  const { getToken, userId } = useAuth();
  const latestToken = React.useRef(getToken);
  React.useEffect(() => { latestToken.current = getToken; }, [getToken]);
  const [snapshot, setSnapshot] = React.useState<{ account: string; value: ComputerUpdateSnapshot } | null>(null);
  React.useEffect(() => {
    if (!userId) return;
    let cancelled = false, client: ComputerUpdateClient | undefined;
    const subscription = AppState.addEventListener('change', (state) => client?.setForeground(state === 'active'));
    void getDeviceId().then((deviceId) => {
      if (cancelled) return;
      client = new ComputerUpdateClient({ apiUrl: ROOM_API_URL, deviceId, releaseId: COMPUTER_RELEASE_ID,
        getToken: () => latestToken.current(), onState: (value) => {
          if (!cancelled) setSnapshot({ account: userId, value });
        } });
      client.setForeground(AppState.currentState === 'active');
    }).catch(() => { /* A missing installation identity must not enroll a different device. */ });
    return () => { cancelled = true; subscription.remove(); client?.close(); };
  }, [userId]);
  const value = snapshot && snapshot.account === userId ? snapshot.value : EMPTY_UPDATE_SNAPSHOT;
  return <UpdateContext.Provider value={value}>{children}</UpdateContext.Provider>;
}
export function useComputerUpdates() { return React.useContext(UpdateContext); }
