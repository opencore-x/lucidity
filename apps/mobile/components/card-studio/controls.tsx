import * as React from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCardColors } from '@/components/native/deck/useCardColors';
import { useColorScheme } from '@/hooks/useColorScheme';
import { FONTS } from '@/lib/fonts';
import { COLORS } from '@/lib/theme';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
export function StudioButton({
  label,
  onPress,
  children,
  secondary,
  disabled,
  busy,
  style,
  accessibilityLabel,
  selected,
}: {
  label?: string;
  onPress: () => void;
  children?: React.ReactNode;
  secondary?: boolean;
  disabled?: boolean;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  selected?: boolean;
}) {
  const colors = useCardColors();
  const reduceMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <AnimatedPressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled, busy: !!busy, selected }}
      disabled={disabled || busy}
      onPressIn={() => {
        scale.set(withTiming(reduceMotion ? 1 : 0.96, { duration: 160 }));
      }}
      onPressOut={() => {
        scale.set(withTiming(1, { duration: 160 }));
      }}
      onPress={onPress}
      style={[
        ui.button,
        {
          backgroundColor: secondary ? 'transparent' : colors.foreground,
          opacity: disabled ? 0.45 : 1,
        },
        style,
        animated,
      ]}>
      {busy && (
        <ActivityIndicator color={secondary ? colors.foreground : colors.background} size="small" />
      )}
      {label && (
        <Text
          style={{
            fontFamily: FONTS.semibold,
            fontSize: 15,
            color: secondary ? colors.foreground : colors.background,
            flexShrink: 1,
          }}
          numberOfLines={2}>
          {label}
        </Text>
      )}
      {children}
    </AnimatedPressable>
  );
}
export function StudioText({
  children,
  size = 15,
  muted = false,
  bold = false,
  style,
  numberOfLines,
}: {
  children: React.ReactNode;
  size?: number;
  muted?: boolean;
  bold?: boolean;
  style?: React.ComponentProps<typeof Text>['style'];
  numberOfLines?: number;
}) {
  const colors = useCardColors();
  return (
    <Text
      numberOfLines={numberOfLines}
      style={[
        {
          fontFamily: bold ? FONTS.semibold : FONTS.regular,
          color: muted ? colors.muted : colors.foreground,
          fontSize: size,
        },
        style,
      ]}>
      {children}
    </Text>
  );
}
export function StudioScreen({
  title,
  children,
  scrollRef,
  footer,
}: {
  title: string;
  children: React.ReactNode;
  scrollRef?: React.Ref<ScrollView>;
  footer?: React.ReactNode;
}) {
  const { colorScheme } = useColorScheme();
  const insets = useSafeAreaInsets();
  const [footerHeight, setFooterHeight] = React.useState(0);
  return (
    <>
      <Stack.Screen
        options={{
          title,
          headerBackButtonDisplayMode: 'minimal',
          contentStyle: { backgroundColor: COLORS[colorScheme].background },
        }}
      />
      {/* Native form sheets size a direct child ScrollView to the current detent.
          A flex wrapper can collapse to zero height and clip that scroll view. */}
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1, backgroundColor: COLORS[colorScheme].background }}
        contentInsetAdjustmentBehavior="automatic"
        scrollIndicatorInsets={footer ? { bottom: footerHeight } : undefined}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          ui.screen,
          footer ? { paddingBottom: ui.screen.paddingBottom + footerHeight } : undefined,
        ]}>
        {children}
      </ScrollView>
      {footer && (
        <View
          onLayout={(event) => setFooterHeight(event.nativeEvent.layout.height)}
          style={{
            // Keep the native scroll viewport full height. Reserve the measured
            // footer in its content instead of shrinking it beside a sibling.
            position: 'absolute',
            bottom: 0,
            left: 0,
            right: 0,
            backgroundColor: COLORS[colorScheme].background,
            paddingTop: 12,
            paddingBottom: Math.max(insets.bottom, 12),
          }}>
          <View
            style={{
              width: '100%',
              maxWidth: 640,
              alignSelf: 'center',
              paddingHorizontal: 20,
              gap: 10,
            }}>
            {footer}
          </View>
        </View>
      )}
    </>
  );
}
export function StudioPanel({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useCardColors();
  return <View style={[ui.panel, { backgroundColor: colors.background }, style]}>{children}</View>;
}
export const ui = StyleSheet.create({
  screen: {
    padding: 20,
    paddingBottom: 48,
    gap: 20,
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  panel: { padding: 20, borderRadius: 24, gap: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  button: {
    minHeight: 48,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 30,
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    minHeight: 48,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontFamily: FONTS.regular,
    fontSize: 16,
    borderWidth: 1,
  },
});
