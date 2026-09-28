import * as React from 'react';
import { Stack, useRouter } from 'expo-router';
import { useAuth, useSession } from '@clerk/clerk-expo';
import { useQuery } from '@tanstack/react-query';
import { Host, Column, Text, Button } from '@expo/ui';
import { apiFetch } from '@/api/client';
import { withRequestTimeout } from '@/lib/request-timeout';
import { AccountDeletionForm } from './account-deletion-form';
import { matchesDeletionConfirmation } from '@/lib/auth/account-deletion';
import {
  beginLocalAccountDeletion,
  saveDeletionMarker,
  forgetDeletionMarker,
} from '@/lib/auth/account-deletion-storage';
import {
  beginAccountVerification,
  verifyAccountStep,
  type VerificationStep,
} from '@/lib/auth/account-reverification';

export default function AccountDeletionScreen() {
  const router = useRouter();
  const { userId: clerkId, signOut } = useAuth();
  const { session } = useSession();
  const [busy, setBusy] = React.useState(false);
  const working = React.useRef(false);
  const [error, setError] = React.useState<string>();
  const [step, setStep] = React.useState<VerificationStep | null>(null);
  const [needsSignIn, setNeedsSignIn] = React.useState(false);
  const preview = useQuery({
    queryKey: ['account-deletion', clerkId],
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await withRequestTimeout(signal, (signal) =>
        apiFetch('/api/account/deletion', { signal }),
      );
      if (!response.ok)
        throw new Error(
          'Could not load your account. Check your connection and retry.',
        );
      return response.json() as Promise<{
        email?: string;
        userId: string;
        status?: 'accepted';
      }>;
    },
  });
  React.useEffect(() => {
    if (preview.data?.status === 'accepted' && clerkId)
      beginLocalAccountDeletion({ clerkId, userId: preview.data.userId });
  }, [preview.data, clerkId]);
  const run = async (action: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch {
      setError(
        'Could not complete this step. Check your connection and try again.',
      );
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  const startVerification = async () => {
    if (!session) {
      setNeedsSignIn(true);
      return;
    }
    try {
      setStep(await beginAccountVerification(session));
      setNeedsSignIn(false);
    } catch {
      setNeedsSignIn(true);
      setError(
        'Sign in again, then return here to confirm deletion. Your account has not been deleted.',
      );
    }
  };
  return (
    <>
      <Stack.Screen
        options={{
          title: 'Delete account',
          headerLargeTitle: false,
          gestureEnabled: !busy,
          headerBackVisible: !busy,
        }}
      />
      {preview.data?.email ? (
        <AccountDeletionForm
          email={preview.data.email}
          busy={busy}
          error={error}
          step={step}
          needsSignIn={needsSignIn}
          onCancel={() => router.back()}
          onSignInAgain={() => {
            void run(async () => {
              await signOut();
            });
          }}
          onRestartVerification={() => {
            void run(startVerification);
          }}
          onVerify={(value) => {
            void run(async () => {
              if (!session || !step) return;
              try {
                setStep(await verifyAccountStep(session, step, value));
              } catch {
                setError(
                  'That verification did not work. Check the code or password and try again.',
                );
              }
            });
          }}
          onDelete={(confirmation) => {
            void run(async () => {
              if (
                !clerkId ||
                !preview.data ||
                !matchesDeletionConfirmation(preview.data.email, confirmation)
              )
                return;
              const account = { clerkId, userId: preview.data.userId };
              // Persist before the request: a crash or lost response cannot skip recovery.
              await saveDeletionMarker({ ...account, pending: true });
              let response: Response;
              try {
                response = await withRequestTimeout(
                  new AbortController().signal,
                  (signal) =>
                    apiFetch('/api/account/deletion', {
                      method: 'POST',
                      body: JSON.stringify({ confirmation }),
                      signal,
                    }),
                );
              } catch {
                beginLocalAccountDeletion({ ...account, pending: true });
                return;
              }
              if (response.status === 202) {
                beginLocalAccountDeletion(account);
                return;
              }
              if (response.status === 401) {
                beginLocalAccountDeletion({ ...account, pending: true });
                return;
              }
              if ([400, 403, 409, 429].includes(response.status))
                await forgetDeletionMarker();
              const body = await response.json();
              if (
                response.status === 403 &&
                body.code === 'REVERIFICATION_REQUIRED'
              ) {
                await startVerification();
                return;
              }
              if (response.status !== 202) {
                setError(
                  typeof body.error === 'string' &&
                    [400, 409, 429, 503].includes(response.status)
                    ? body.error
                    : 'Could not delete your account. Please try again.',
                );
                return;
              }
            });
          }}
        />
      ) : (
        <Host style={{ flex: 1 }}>
          <Column spacing={20} style={{ padding: 24 }}>
            <Text>
              {preview.isError
                ? 'Could not load your account. Check your connection and retry.'
                : 'Loading your account…'}
            </Text>
            {preview.isError && (
              <Button
                label="Retry"
                onPress={() => {
                  void preview.refetch();
                }}
              />
            )}
          </Column>
        </Host>
      )}
    </>
  );
}
