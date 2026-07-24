import { Stack } from 'expo-router';

import { NATIVE_FONTS } from '@/lib/fonts';
import { FleetProvider } from '@/hooks/useFleetContext';

// A coding screen wants an opaque, compact header (not the transparent large title
// the other tabs use) so the pinned composer + scroll content lay out below it.
//
// FleetProvider wraps the stack so the board (index) and each worker's own screen
// (worker/[id]) share one fleet — the drill-down is a pushed route now, not in-screen state.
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
