import { Stack } from 'expo-router';

import { LARGE_TITLE_SCREEN_OPTIONS } from '@/lib/headerConfig';
import { NATIVE_FONTS } from '@/lib/fonts';
import { WorktreesProvider } from '@/hooks/useWorktreesContext';

// Keep settings inside Code so the shared tab navigation stays visible.
export const unstable_settings = { initialRouteName: 'index' };
export default function CodeLayout() {
  return (
    <WorktreesProvider>
      <Stack
        screenOptions={{
          headerLargeTitle: false,
          headerShadowVisible: false,
          headerTitleStyle: { fontFamily: NATIVE_FONTS.bold, fontSize: 19 },
        }}
      >
        {/* A tab tap opens the first screen declared here; `unstable_settings` only covers links. */}
        <Stack.Screen name="index" />
        <Stack.Screen name="archived-worktrees" options={LARGE_TITLE_SCREEN_OPTIONS} />
        <Stack.Screen name="repo-settings" options={LARGE_TITLE_SCREEN_OPTIONS} />
      </Stack>
    </WorktreesProvider>
  );
}
