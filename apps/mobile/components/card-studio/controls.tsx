import { useDeckCardLayout } from '@/components/native/deck/DeckCardLayout';
import * as React from 'react';
import {
  ActivityIndicator,
  useWindowDimensions,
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
import { BlurTargetView, BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCardColors } from '@/components/native/deck/useCardColors';
import { useColorScheme } from '@/hooks/useColorScheme';
import { FONTS } from '@/lib/fonts';
import { COLORS } from '@/lib/theme';
import { useCardStudio } from '@/hooks/useCardStudio';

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
  maxFontSizeMultiplier,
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
  maxFontSizeMultiplier?: number;
}) {
  const colors = useCardColors();
  const reduceMotion = useReducedMotion();
  const { fontScale } = useWindowDimensions();
  const tile = useDeckCardLayout();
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
        tile && { paddingHorizontal: 12, gap: 6 },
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
          key={fontScale}
          maxFontSizeMultiplier={maxFontSizeMultiplier}
          style={{
            fontFamily: FONTS.semibold,
            fontSize: tile ? 13 : 15,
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
  maxFontSizeMultiplier,
}: {
  children: React.ReactNode;
  size?: number;
  muted?: boolean;
  bold?: boolean;
  style?: React.ComponentProps<typeof Text>['style'];
  numberOfLines?: number;
  maxFontSizeMultiplier?: number;
}) {
  const colors = useCardColors();
  return (
    <Text
      maxFontSizeMultiplier={maxFontSizeMultiplier}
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
  const blurTarget = React.useRef<View>(null);
  const [footerHeight, setFooterHeight] = React.useState(0);
  const footerBottom = Math.max(insets.bottom, 12);
  const footerInset = footer ? footerHeight + footerBottom : 0;
  const page = (
    <ScrollView
      ref={scrollRef}
      testID="studio-page"
      style={{ flex: 1, backgroundColor: COLORS[colorScheme].background }}
      contentInsetAdjustmentBehavior="automatic"
      scrollIndicatorInsets={footer ? { bottom: footerInset } : undefined}
      nestedScrollEnabled
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[ui.screen, { paddingBottom: ui.screen.paddingBottom + footerInset }]}>
      {children}
      <StudioSyncStatus />
    </ScrollView>
  );
  return (
    <>
      <Stack.Screen
        options={{
          title,
          headerBackButtonDisplayMode: 'minimal',
          contentStyle: { backgroundColor: COLORS[colorScheme].background },
        }}
      />
      {footer ? (
        // Keep this native boundary when replacing the info sheet with the gallery.
        // Flattening it exposes the page and overlay to iOS sheet frame correction,
        // which shrinks and offsets the scroll view. Info sheets keep a direct ScrollView.
        <View collapsable={false} testID="studio-screen" style={{ flex: 1 }}>
          {process.env.EXPO_OS === 'android' ? (
            <BlurTargetView ref={blurTarget} style={{ flex: 1 }}>
              {page}
            </BlurTargetView>
          ) : (
            page
          )}
          <View
            pointerEvents="box-none"
            onLayout={(event) => setFooterHeight(event.nativeEvent.layout.height)}
            style={{
              position: 'absolute',
              bottom: footerBottom,
              left: 0,
              right: 0,
              paddingHorizontal: 20,
            }}>
            <View
              testID="studio-footer"
              style={{
                width: '100%',
                maxWidth: 600,
                alignSelf: 'center',
                borderRadius: 28,
                overflow: 'hidden',
                padding: 12,
                gap: 8,
              }}>
              <BlurView
                pointerEvents="none"
                tint={colorScheme === 'dark' ? 'systemThinMaterialDark' : 'systemThinMaterialLight'}
                intensity={85}
                blurTarget={blurTarget}
                blurMethod="dimezisBlurViewSdk31Plus"
                style={StyleSheet.absoluteFill}
              />
              {footer}
            </View>
          </View>
        </View>
      ) : (
        // Native form sheets size a direct child ScrollView to the current detent.
        // A flex wrapper can collapse to zero height and clip that scroll view.
        page
      )}
    </>
  );
}
/** Quiet, account-wide recovery controls. Ordinary flips never show network progress. */
export function StudioSyncStatus() {
  const { syncState, retrySync, store } = useCardStudio();
  const [longPending, setLongPending] = React.useState(false);
  const pending = syncState.pending > 0;
  if (!pending && longPending) setLongPending(false);
  React.useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setLongPending(true), 2000);
    return () => clearTimeout(timer);
  }, [pending]);
  if (
    !syncState.storageError &&
    !syncState.failures.length &&
    !syncState.authRequired &&
    !longPending
  )
    return null;
  return (
    <View style={{ gap: 8 }} accessibilityLiveRegion="polite">
      <StudioText muted size={13}>
        {syncState.storageError ??
          (syncState.authRequired
            ? 'Sign in again to sync your saved changes.'
            : syncState.failures.length
              ? 'Some changes couldn’t sync. Your other changes are safe.'
              : syncState.offline
                ? 'Saved on this device · waiting to sync'
                : 'Saved on this device · syncing…')}
      </StudioText>
      {(syncState.storageError ||
        syncState.failures.length > 0 ||
        syncState.authRequired ||
        syncState.offline) && (
        <StudioButton
          label="Retry sync"
          secondary
          onPress={() => {
            void retrySync().catch(() => {});
          }}
        />
      )}
      {syncState.failures.map((op) => (
        <View key={op.id} style={{ gap: 4 }}>
          <StudioText muted size={13}>
            {op.failure}
          </StudioText>
          <StudioButton
            label="Discard failed change"
            secondary
            onPress={() => {
              void store.discardFailure(op.id).catch(() => {});
            }}
          />
        </View>
      ))}
    </View>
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
