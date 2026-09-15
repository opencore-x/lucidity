import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useUser } from '@clerk/clerk-expo';
import { Stack, useRouter } from 'expo-router';

/** Cold-start fallback when the OAuth return link is delivered directly to the app. */
export default function GitHubConnect() {
  const { user, isLoaded } = useUser();
  const router = useRouter();
  useEffect(() => {
    if (!isLoaded) return;
    let cancelled = false;
    void (user?.reload() ?? Promise.resolve())
      .catch(() => {})
      .finally(() => {
        if (!cancelled) router.replace('/(tabs)/(dashboard)');
      });
    return () => {
      cancelled = true;
    };
  }, [isLoaded, user, router]);
  return (
    <>
      <Stack.Screen options={{ title: 'Connecting GitHub', headerBackVisible: false }} />
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator />
      </View>
    </>
  );
}
