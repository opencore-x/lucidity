import * as React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { FONTS } from '@/lib/fonts';

const MUTED_GRAY = '#8E8E93';

/**
 * Relative luminance of a `#rgb` / `#rrggbb` colour, or null when it does not parse.
 *
 * Needed because `tintColor` is a project's own colour, chosen by whoever made the project,
 * so nothing guarantees white text will read on it. sRGB coefficients, no gamma correction:
 * this only has to answer "light or dark", not match a contrast spec.
 */
function luminance(hex: string): number | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
  const n = parseInt(h, 16);
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
}

/**
 * Android twin of the segmented toggle (Active / Completed / Deferred), as a Material filter
 * chip rather than iOS's glass capsule. There is no glass on Android and no way to fake one,
 * and a filter chip is what Material already means by "one of these is on".
 *
 * Selected is a filled container, unselected is an outline. Same three states and the same
 * inline count as iOS, dimmed the same way so it reads as a number beside the label rather
 * than as a second label.
 *
 * `tintColor` is a project's colour — data, not brand — so it still fills the selected chip,
 * with the label flipped to whichever of black or white reads on it. Without one the fill is
 * a neutral tonal step, which is the greyscale answer for the rest of the app.
 */
export function SegmentTab({
  label,
  count,
  selected,
  onPress,
  tintColor,
}: {
  label: string;
  count: number;
  selected: boolean;
  onPress: () => void;
  tintColor?: string | null;
}) {
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  const fg = COLORS[dark ? 'dark' : 'light'].foreground;

  const lum = selected && tintColor ? luminance(tintColor) : null;
  const container = selected
    ? lum !== null
      ? tintColor!
      : dark
        ? 'rgba(255,255,255,0.16)'
        : 'rgba(0,0,0,0.10)'
    : 'transparent';
  // Named on every branch. An undefined colour on an RN `<Text>` is flat black, not the
  // adaptive label colour, which is invisible on a dark chip.
  const content = selected ? (lum !== null ? (lum > 0.6 ? '#000000' : '#FFFFFF') : fg) : MUTED_GRAY;

  return (
    <Pressable
      onPress={onPress}
      android_ripple={{ color: dark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.10)' }}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={[
        styles.chip,
        { backgroundColor: container },
        selected ? null : { borderWidth: 1, borderColor: dark ? 'rgba(255,255,255,0.24)' : 'rgba(0,0,0,0.20)' },
      ]}>
      <View style={styles.row}>
        <Text numberOfLines={1} style={[styles.label, { color: content }]}>
          {label}
        </Text>
        <Text numberOfLines={1} style={[styles.count, { color: content }]}>
          {String(count)}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  /** Keep the 32dp minimum while allowing larger text to grow the chip. */
  chip: { minHeight: 32, paddingVertical: 6, borderRadius: 8, paddingHorizontal: 12, justifyContent: 'center', overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  label: { fontFamily: FONTS.regular, fontSize: 14 },
  count: { fontFamily: FONTS.regular, fontSize: 14, opacity: 0.55 },
});
