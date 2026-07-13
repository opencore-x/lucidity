import { Stack } from 'expo-router';

import { NATIVE_FONTS } from '@/lib/fonts';

// A coding screen wants an opaque, compact header (not the transparent large title
// the other tabs use) so the pinned composer + scroll content lay out below it.
export default function CodeLayout() {
  return (
    <Stack
      screenOptions={{
        headerLargeTitle: false,
        headerShadowVisible: false,
        headerTitleStyle: { fontFamily: NATIVE_FONTS.bold, fontSize: 19 },
      }}
    />
  );
}
