import { Stack } from 'expo-router';

// A coding screen wants an opaque, compact header (not the transparent large title
// the other tabs use) so the pinned composer + scroll content lay out below it.
export default function CodeLayout() {
  return (
    <Stack
      screenOptions={{
        headerLargeTitle: false,
        headerShadowVisible: false,
        headerTitleStyle: { fontWeight: 'bold', fontSize: 19 },
      }}
    />
  );
}
