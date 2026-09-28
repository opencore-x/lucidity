import * as React from 'react';
import { useAuth } from '@clerk/clerk-expo';
import { Host, Column, Text, Button } from '@expo/ui';
import * as SplashScreen from 'expo-splash-screen';
import {
  deletionRecovery,
  finishAccountDeletion,
} from '@/lib/auth/account-deletion';
import { getApiUrl } from '@/api/client';
import { withRequestTimeout } from '@/lib/request-timeout';
import {
  useAccountDeletion,
  loadDeletionMarker,
  saveDeletionMarker,
  forgetDeletionMarker,
  clearDeletedAccountData,
} from '@/lib/auth/account-deletion-storage';

export function AccountDeletionBoundary({
  children,
}: {
  children: React.ReactNode;
}) {
  const account = useAccountDeletion((s) => s.account);
  const { signOut, userId, isLoaded, getToken } = useAuth();
  const [loaded, setLoaded] = React.useState(false);
  const [error, setError] = React.useState(false);
  const [uncertain, setUncertain] = React.useState(false);
  const [clearingUnconfirmed, setClearingUnconfirmed] = React.useState(false);
  const [attempt, retry] = React.useReducer((n) => n + 1, 0);
  const running = React.useRef(false);
  React.useEffect(() => {
    if (loaded) return;
    let alive = true;
    void loadDeletionMarker()
      .then((saved) => {
        if (!alive) return;
        if (saved) useAccountDeletion.setState({ account: saved });
        setLoaded(true);
        setError(false);
      })
      .catch(() => {
        if (alive) {
          setError(true);
          void SplashScreen.hideAsync();
        }
      });
    return () => {
      alive = false;
    };
  }, [loaded, attempt]);
  React.useEffect(() => {
    if (!loaded || !account || !isLoaded || running.current || uncertain)
      return;
    running.current = true;
    setError(false);
    void SplashScreen.hideAsync();
    void (async () => {
      if (account.pending && !clearingUnconfirmed) {
        const token = userId === account.clerkId ? await getToken() : null;
        if (!token) {
          setUncertain(true);
          return;
        }
        // ApiProvider stays unmounted during recovery. Use this session directly.
        const response = await withRequestTimeout(
          new AbortController().signal,
          (signal) =>
            fetch(`${getApiUrl()}/api/account/deletion`, {
              headers: { Authorization: `Bearer ${token}` },
              cache: 'no-store',
              signal,
            }),
          15_000,
        );
        const outcome = deletionRecovery(response.status);
        if (outcome === 'not-accepted') {
          await forgetDeletionMarker();
          useAccountDeletion.setState({ account: null });
          return;
        }
        if (outcome === 'sign-in-required') {
          setUncertain(true);
          return;
        }
        if (outcome === 'retry') throw new Error('Could not check deletion');
      }
      await finishAccountDeletion({
        persist: async () => {
          await saveDeletionMarker({ ...account, pending: false });
          if (account.pending)
            useAccountDeletion.setState({
              account: { ...account, pending: false },
            });
        },
        clearLocal: () => clearDeletedAccountData(account),
        signOut: async () => {
          if (userId === account.clerkId) await signOut();
        },
        forget: forgetDeletionMarker,
      });
      useAccountDeletion.setState({ account: null });
    })()
      .catch(() => setError(true))
      .finally(() => {
        running.current = false;
      });
  }, [
    loaded,
    account,
    isLoaded,
    userId,
    signOut,
    getToken,
    attempt,
    uncertain,
    clearingUnconfirmed,
  ]);
  if (loaded && !account) return children;
  if (!account && !error) return null;
  return (
    <Host style={{ flex: 1 }}>
      <Column spacing={20} style={{ padding: 28 }}>
        <Text>
          {uncertain
            ? 'Check your deletion request'
            : account?.pending && !clearingUnconfirmed
              ? 'Checking your deletion request'
              : account
                ? 'Clearing this device'
                : 'Could not open local account storage'}
        </Text>
        <Text>
          {uncertain
            ? 'Your sign-in has ended, so we could not confirm the request. Clear this device and sign out. If your account still exists, sign in again and retry deletion.'
            : error
              ? 'This step could not finish. Check your connection and retry.'
              : account?.pending && !clearingUnconfirmed
                ? 'Checking whether your request was accepted…'
                : 'Clearing saved account data from this device…'}
        </Text>
        {error && <Button label="Retry" onPress={retry} />}
        {uncertain && (
          <Button
            label="Clear this device and sign out"
            onPress={() => {
              setClearingUnconfirmed(true);
              setUncertain(false);
            }}
          />
        )}
      </Column>
    </Host>
  );
}
