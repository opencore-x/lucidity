import * as React from 'react';
import { Pressable, StyleSheet, Text, View, type TextStyle } from 'react-native';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';

/** SwiftUI weight names to React Native's numeric ones. The prop is the SwiftUI vocabulary and
 *  the call sites are written in it, so the twin translates rather than changing the API. */
const WEIGHT: Record<string, TextStyle['fontWeight']> = {
  regular: '400',
  medium: '500',
  semibold: '600',
  bold: '700',
};

/**
 * Android twin of the small glass pill.
 *
 * A Material chip in place of the capsule of glass: same 13pt label, same inline count dimmed to
 * 0.55, same two jobs. With `onPress` it is an action (the Today / This week filters, Read more,
 * Edit) and gets a ripple; without one it is a static label (the Today section headers) and is a
 * plain `View`, so nothing about it invites a tap.
 *
 * The fill is a translucent neutral rather than a step off `SURFACES`, and that is the point: the
 * same pill is drawn over the page on one screen and over a grouped list card on another, and an
 * overlay picks up whichever it is sitting on. It is also deliberately faint, because `color` is a
 * status colour the caller chose (amber for due today, red for overdue, muted for later) and that
 * colour is the whole content of the pill. A container with any weight of its own competes with it.
 *
 * `color` is passed through rather than mapped onto the Android accent for the same reason: it is
 * data, not brand, so the greyscale seed has no opinion about it. The fallback when a caller names
 * none has to be a real colour, since an undefined `color` on an RN `<Text>` is flat black rather
 * than the adaptive label colour, and a header pill would vanish on the dark scheme.
 */
export function PillButton({
  label,
  count,
  color,
  weight,
  onPress,
}: {
  label: string;
  count?: number;
  color?: string;
  weight?: 'regular' | 'medium' | 'semibold' | 'bold';
  onPress?: () => void;
}) {
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  const fg = color ?? COLORS[dark ? 'dark' : 'light'].foreground;
  const labelStyle = [styles.label, { color: fg, fontWeight: weight ? WEIGHT[weight] : '400' }];

  const content = (
    <>
      <Text numberOfLines={1} style={labelStyle}>
        {label}
      </Text>
      {count != null ? (
        <Text numberOfLines={1} style={[...labelStyle, styles.count]}>
          {String(count)}
        </Text>
      ) : null}
    </>
  );

  const fill = { backgroundColor: dark ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.06)' };

  if (!onPress) {
    return <View style={[styles.pill, fill]}>{content}</View>;
  }

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      // Masked to the capsule rather than borderless: an unbounded ripple on a pill spills into a
      // square, which is the tell that a control was ported without being looked at.
      android_ripple={{ color: dark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.10)' }}
      style={[styles.pill, fill]}>
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  /** iOS's `padding({ horizontal: 12, vertical: 6 })` around a 13pt label, on a capsule. */
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    overflow: 'hidden',
  },
  label: { fontSize: 13 },
  count: { opacity: 0.55 },
});
