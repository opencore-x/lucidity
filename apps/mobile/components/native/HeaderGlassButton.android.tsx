import * as React from 'react';
import { ActivityIndicator, Pressable, StyleSheet } from 'react-native';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { useColorScheme } from '@/hooks/useColorScheme';
import { ATTENTION_YELLOW } from '@/lib/theme';

/**
 * Android twin of the SwiftUI nav-header glass button.
 *
 * There is no glass here and there is no way to fake it: `@expo/ui` ships no blur or haze
 * on Android, and Compose's `blur()` blurs the node's own content rather than the backdrop.
 * So this is Material's answer instead, a circular icon button on a low tonal surface with
 * a ripple. Same 36pt footprint, same meaning, same attention colour.
 *
 * `borderless` ripple with a radius rather than the default: an unbounded ripple on a round
 * button spills into a square, which is the tell that a control was ported without being
 * looked at.
 */
const SIZE = 36;

export function HeaderGlassButton({
  systemImage,
  onPress,
  attention = false,
  accessibilityLabel,
  disabled = false,
  loading = false,
}: {
  systemImage: string;
  onPress: () => void;
  attention?: boolean;
  accessibilityLabel?: string;
  disabled?: boolean;
  loading?: boolean;
}) {
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      android_ripple={{
        color: dark ? '#FFFFFF22' : '#00000018',
        borderless: true,
        radius: SIZE / 2,
      }}
      style={[styles.button, { backgroundColor: dark ? '#FFFFFF14' : '#00000010' }]}>
      {loading ? <ActivityIndicator color={dark ? '#FFFFFF' : '#000000'} /> : <SfIcon
        name={systemImage}
        size={19}
        color={attention ? ATTENTION_YELLOW : dark ? '#FFFFFF' : '#000000'}
      />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
