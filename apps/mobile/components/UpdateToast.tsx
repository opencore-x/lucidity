import * as React from 'react';
import { useWindowDimensions } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { Button, Host, HStack, Spacer, Text } from '@expo/ui/swift-ui';
import { buttonStyle, frame, glassEffect, padding } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { restartIntoUpdate, useUpdateReady } from '@/hooks/useAppUpdates';
import { useToastStore } from '@/stores/toastStore';
import { useToastPlacement } from '@/components/toastPlacement';

/**
 * "Update ready" once an OTA update has downloaded. Same glass capsule and placement as the undo
 * toast, which wins while it is showing: undo is time-limited, this is not. "Later" hides it
 * until the next launch, where the update applies anyway.
 */
export function UpdateToast() {
  const ready = useUpdateReady();
  const [later, setLater] = React.useState(false);
  const undoShowing = useToastStore((s) => s.visible);
  const { bottom, leading } = useToastPlacement();
  const { width } = useWindowDimensions();
  const { colorScheme } = useColorScheme();

  if (!ready || later || undoShowing) return null;

  // Same arithmetic as the undo toast: the frame sizes the content, and the horizontal padding
  // adds 16pt each side outside it.
  const barWidth = width - leading - 32 - 32;

  return (
    <Animated.View
      entering={FadeInDown.duration(250)}
      exiting={FadeOutDown.duration(200)}
      style={{ position: 'absolute', bottom, left: 16 + leading, right: 16 }}
      pointerEvents="box-none">
      <Host matchContents colorScheme={colorScheme === 'dark' ? 'dark' : 'light'}>
        <HStack
          spacing={12}
          modifiers={[
            frame({ width: barWidth }),
            padding({ horizontal: 16, vertical: 12 }),
            glassEffect({ glass: { variant: 'regular' }, shape: 'capsule' }),
          ]}>
          <Text>Update ready</Text>
          <Spacer />
          <Button label="Later" onPress={() => setLater(true)} modifiers={[buttonStyle('borderless')]} />
          <Button label="Restart" onPress={restartIntoUpdate} modifiers={[buttonStyle('borderless')]} />
        </HStack>
      </Host>
    </Animated.View>
  );
}
