import * as React from 'react';
import { useAuth } from '@clerk/clerk-expo';
import { useLocalSearchParams, Stack, useRouter } from 'expo-router';
import { Host, FieldGroup, Text, Button } from '@expo/ui';
import { CodingActivityLink } from '@/lib/codingActivity/link';
import { usePendingCodingActivityStore } from '@/stores/pendingCodingActivityStore';

export default function CodingActivityLinkScreen() {
  const params = useLocalSearchParams();
  const { isLoaded, isSignedIn, userId } = useAuth();
  const router = useRouter();
  const parsed = CodingActivityLink.safeParse(params);
  const target = parsed.success ? parsed.data : null;
  const hydrated = usePendingCodingActivityStore(s => s.hydrated);
  const key = target && JSON.stringify(target);
  React.useEffect(() => {
    if (!isLoaded || !hydrated || !key) return;
    const target = CodingActivityLink.parse(JSON.parse(key));
    if (isSignedIn && userId !== target.account) { usePendingCodingActivityStore.getState().setTarget(null); return; }
    usePendingCodingActivityStore.getState().setTarget(target);
    if (isSignedIn) router.replace('/(tabs)/(code)');
  }, [isLoaded, isSignedIn, userId, key, hydrated, router]);
  return <><Stack.Screen options={{ title: 'Coding session' }} />
    <Host style={{ flex: 1 }}><FieldGroup><FieldGroup.Section>
      <Text textStyle={{ fontSize: 16 }}>{!target ? 'This session link is incomplete.' : isSignedIn && target.account !== userId
        ? 'This activity belongs to another Lucidity account.' : isSignedIn ? 'Opening your session…' : 'Sign in to open this coding session.'}</Text>
      {!isSignedIn && <Button label="Sign in" onPress={() => router.push('/(auth)/sign-in')} />}
    </FieldGroup.Section></FieldGroup></Host>
  </>;
}
