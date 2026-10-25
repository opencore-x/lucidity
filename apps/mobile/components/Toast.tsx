import * as React from 'react';
import { useWindowDimensions } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { Button, Host, HStack, Image, Spacer, Text } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  buttonStyle,
  frame,
  glassEffect,
  contentShape,
  shapes,
  lineLimit,
  padding,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useToastStore } from '@/stores/toastStore';
import { useToastPlacement } from '@/components/toastPlacement';

/**
 * The app-wide undo toast. Painted with native iOS 26 Liquid Glass (capsule) via
 * `@expo/ui`, matching the in-sheet `NativeUndoBar` in GlobalTaskSheet — both subscribe
 * to the same `toastStore`. Reanimated still drives the entrance/exit on the wrapper;
 * the glass material itself is the native SwiftUI `HStack`.
 */
export function Toast() {
  const { visible, message, actionLabel, handleUndo, onSettings, handleSettings } = useToastStore();
  const { bottom: bottomOffset, leading: leadingOffset } = useToastPlacement();
  const { width } = useWindowDimensions();
  const { colorScheme } = useColorScheme();

  if (!visible) return null;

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
            padding({ horizontal: 16, vertical: onSettings || actionLabel !== 'Undo' ? 4 : 12 }),
            glassEffect({ glass: { variant: 'regular' }, shape: 'capsule' }),
          ]}>
          <Text modifiers={onSettings || actionLabel !== 'Undo' ? [lineLimit(1)] : []}>{message}</Text>
          <Spacer />
          {onSettings ? (
            <HStack spacing={0}>
              <Button
                onPress={handleUndo}
                modifiers={[buttonStyle('borderless'), accessibilityLabel('Undo')]}>
                <Image
                  systemName="arrow.uturn.backward"
                  size={20}
                  modifiers={[frame({ width: 44, height: 44 }), contentShape(shapes.rectangle())]}
                />
              </Button>
              <Button
                onPress={handleSettings}
                modifiers={[buttonStyle('borderless'), accessibilityLabel('Repo settings')]}>
                <Image
                  systemName="gearshape"
                  size={20}
                  modifiers={[frame({ width: 44, height: 44 }), contentShape(shapes.rectangle())]}
                />
              </Button>
            </HStack>
          ) : (
            <Button onPress={handleUndo} modifiers={[buttonStyle('borderless')]}>
              <Text
                modifiers={actionLabel !== 'Undo'
                  ? [frame({ minHeight: 44 }), contentShape(shapes.rectangle())]
                  : []}>
                {actionLabel}
              </Text>
            </Button>
          )}
        </HStack>
      </Host>
    </Animated.View>
  );
}
