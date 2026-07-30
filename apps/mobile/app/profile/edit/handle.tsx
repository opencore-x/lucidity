import * as React from 'react';
import { View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { HandleGate } from '@/components/HandleGate';
import { useColorScheme } from '@/hooks/useColorScheme';
import { layout } from '@/lib/layout';
import { COLORS } from '@/lib/theme';

/**
 * Changing your @handle.
 *
 * The same picker as the onboarding gate, in a different frame — the availability
 * debounce, the "will be saved as @…" preview and the taken/reserved verdicts are all
 * the fiddly part, and having a second copy of them is how the two drift into
 * disagreeing about what's a legal handle.
 *
 * Nested under /profile/edit rather than living at /profile/handle: the profile route
 * is /profile/[handle], so a sibling static segment would shadow whoever claims that
 * word. Three segments can't collide.
 */
export default function ChangeHandleScreen() {
  const { colorScheme: scheme } = useColorScheme();
  const router = useRouter();

  return (
    <>
      <Stack.Screen options={{ title: 'Change Handle', headerLargeTitle: false }} />
      <View style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
        <HandleGate
          title="Change your handle"
          subtitle="Your old handle is freed the moment you save it, so a link someone saved can end up pointing at a different person."
          submitLabel="Save"
          // NOT router.back(). The screen underneath is /profile/<OLD handle>, which
          // stops resolving the instant the rename lands — you'd return from a
          // successful save to "No one is using @old". dismissTo pops back to the
          // profile route itself and re-points it at the new handle, dropping the edit
          // screens on the way.
          onClaimed={(handle) => router.dismissTo(`/profile/${handle}`)}
        />
      </View>
    </>
  );
}
