import * as React from 'react';
import { useWindowDimensions } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePathname } from 'expo-router';
import { Button, Host, HStack, Spacer, Text } from '@expo/ui/swift-ui';
import { buttonStyle, frame, glassEffect, padding } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useToastStore } from '@/stores/toastStore';
import { useChromeInsets } from '@/components/tabbar/chrome';

// Routes pushed at the root stack (no native tab bar). On these the toast sits snug
// above the home indicator; everywhere else it clears the floating glass tab bar.
const PUSHED_ROUTE = /^\/(project|milestone|note|settings)/;

/**
 * The app-wide undo toast. Painted with native iOS 26 Liquid Glass (capsule) via
 * `@expo/ui`, matching the in-sheet `NativeUndoBar` in GlobalTaskSheet — both subscribe
 * to the same `toastStore`. Reanimated still drives the entrance/exit on the wrapper;
 * the glass material itself is the native SwiftUI `HStack`.
 */
export function Toast() {
  const { visible, message, handleUndo } = useToastStore();
  const insets = useSafeAreaInsets();
  const chrome = useChromeInsets();
  const { width } = useWindowDimensions();
  const { colorScheme } = useColorScheme();
  const pathname = usePathname();

  if (!visible) return null;

  // Tab screens show the floating bar, so clear it. Pushed detail screens have none, so sit just
  // above the home indicator. The toast mounts at the root layout, *outside* the inflated
  // safe-area provider in `(tabs)/_layout.tsx`, so it sees the real inset and has to add the
  // bar's height itself — hence `useChromeInsets` rather than a hand-copied number.
  // A pushed detail screen covers the tab shell entirely, rail and all, so on one of those the
  // toast owes the chrome nothing on either axis.
  const overChrome = !PUSHED_ROUTE.test(pathname);
  const bottomOffset = insets.bottom + (overChrome ? chrome.bottom : 8);
  const leadingOffset = overChrome ? chrome.left : 0;

  // matchContents sizes the Host to the SwiftUI content, so give the HStack an explicit
  // width for the Spacer to push Undo to the edge. The frame sizes the *content*, and
  // `padding({ horizontal: 16 })` then adds 16pt on each side outside it — so subtract
  // that 32pt total, otherwise the glass capsule overflows the right inset and clips.
  const barWidth = width - leadingOffset - 32 - 32;

  return (
    <Animated.View
      entering={FadeInDown.duration(250)}
      exiting={FadeOutDown.duration(200)}
      style={{
        position: 'absolute',
        bottom: bottomOffset,
        left: 16 + leadingOffset,
        right: 16,
      }}
      pointerEvents="box-none">
      <Host matchContents colorScheme={colorScheme === 'dark' ? 'dark' : 'light'}>
        <HStack
          spacing={12}
          modifiers={[
            frame({ width: barWidth }),
            padding({ horizontal: 16, vertical: 12 }),
            glassEffect({ glass: { variant: 'regular' }, shape: 'capsule' }),
          ]}>
          <Text>{message}</Text>
          <Spacer />
          <Button label="Undo" onPress={handleUndo} modifiers={[buttonStyle('borderless')]} />
        </HStack>
      </Host>
    </Animated.View>
  );
}
