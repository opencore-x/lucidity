import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { useAuth } from '@clerk/clerk-expo';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { GITHUB_CONNECT_REDIRECT } from '@lucidity/shared';
import { completeGitHubCallback } from '@/api/github';
import { Text } from '@/components/ui/text';
import { useThemeColors } from '@/hooks/useColorScheme';
import { githubConnectionErrorMessage, githubConnectionKey } from '@/lib/auth/githubConnection';
import { API_URL } from '@/stores/envStore';

/** Handles a cold-start return as well as a link delivered alongside the auth browser. */
export default function GitHubConnect() {
  const { userId, isLoaded, getToken } = useAuth();
  const router = useRouter();
  const client = useQueryClient();
  const colors = useThemeColors();
  const params = useLocalSearchParams<{ code?: string; state?: string; error?: string }>();
  const [error, setError] = useState<string | null>(null);
  const completion = useRef<Promise<void> | null>(null);
  const { code, state, error: providerError } = params;
  useEffect(() => {
    if (!isLoaded || !userId) return;
    let cancelled = false;
    completion.current ??= (async () => {
      const url = new URL(GITHUB_CONNECT_REDIRECT);
      if (code) url.searchParams.set('code', code);
      if (state) url.searchParams.set('state', state);
      if (providerError) url.searchParams.set('error', providerError);
      // Let authentication initialize before a cold-start API request.
      await getToken();
      const connection = await completeGitHubCallback(`${API_URL}:${userId}`, url.toString());
      await client.cancelQueries({ queryKey: githubConnectionKey(API_URL, userId) });
      client.setQueryData(githubConnectionKey(API_URL, userId), { available: true, connection });
    })();
    void completion.current
      .then(() => {
        if (!cancelled) router.replace('/(tabs)/(dashboard)');
      })
      .catch((error) => {
        if (!cancelled) setError(githubConnectionErrorMessage(error));
      });
    return () => {
      cancelled = true;
    };
  }, [isLoaded, userId, getToken, router, client, code, state, providerError]);
  return (
    <>
      <Stack.Screen options={{ title: 'Connect GitHub', headerBackVisible: false }} />
      <View
        style={{
          flex: 1,
          padding: 32,
          gap: 24,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.background,
        }}>
        {error ? (
          <>
            <Text style={{ textAlign: 'center' }}>{error}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.replace('/(tabs)/(dashboard)')}
              style={{ padding: 16 }}>
              <Text>Back to dashboard</Text>
            </Pressable>
          </>
        ) : (
          <ActivityIndicator />
        )}
      </View>
    </>
  );
}
