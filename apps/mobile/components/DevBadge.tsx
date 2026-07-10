import * as React from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * A dev-only pill in the top-left corner. `__DEV__` is false in Release, so `ios:prod`
 * builds render nothing.
 *
 * It's here because a Debug build and a Release build look identical on the device, and a
 * Release build silently ignores every edit — its bundle is baked in. Without this, a stale
 * binary is indistinguishable from a fix that didn't work, which costs a debugging round.
 *
 * Sits above the safe-area top so it clears the diagnostics button rather than colliding with
 * it. `pointerEvents="none"` so it never eats a tap either way.
 */
export function DevBadge() {
  const insets = useSafeAreaInsets();

  if (!__DEV__) return null;

  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: insets.top - 34,
        left: 22,
        paddingHorizontal: 4,
        paddingVertical: 1,
        borderRadius: 4,
        backgroundColor: '#FF9F0A',
      }}>
      <Text style={{ fontSize: 6, fontWeight: '700', letterSpacing: 0.4, color: '#000000' }}>
        DEV
      </Text>
    </View>
  );
}
