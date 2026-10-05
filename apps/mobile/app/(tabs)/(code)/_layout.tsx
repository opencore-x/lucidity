import { Stack } from 'expo-router';

import { NATIVE_FONTS } from '@/lib/fonts';
import { FleetProvider } from '@/hooks/useFleetContext';

// One chat screen selects Main and sibling worktrees without pushing a route.
export default function CodeLayout() {
  return (
    <FleetProvider>
      <Stack
        screenOptions={{
          headerLargeTitle: false,
          headerShadowVisible: false,
          headerTitleStyle: { fontFamily: NATIVE_FONTS.bold, fontSize: 19 },
        }}
      />
    </FleetProvider>
  );
}
