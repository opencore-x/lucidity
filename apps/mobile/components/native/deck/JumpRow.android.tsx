import * as React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { useCardColors } from './useCardColors';
import {
  SQUIRCLE_SIZE,
  SQUIRCLE_PADDING,
  SQUIRCLE_RADIUS,
  SQUIRCLE_GAP,
  JUMP_ROW_HEIGHT,
  DESTINATIONS,
  type Destination,
} from './destinations';

// `export *`, matching the iOS file exactly. Listing names by hand is how `squircleFootprint`
// went missing: the Tasks screen imports it from here, got `undefined`, and died with
// "undefined is not a function" pointing at a line of arithmetic that was perfectly fine.
export * from './destinations';

/**
 * Android twin of the shortcut row under the Deck. The destination list itself is imported
 * from the iOS file rather than copied, so a new shortcut appears on both platforms at once.
 *
 * No `Host` here, so unlike iOS there is no separate `JumpRowContent`. That split exists on
 * iOS because the Tasks screen renders the row inside a SwiftUI `List` where a nested Host
 * would red-screen; a plain RN row has no such problem and drops into either place. The
 * export is kept as an alias so callers of both names resolve.
 */
export function JumpRow({
  inset,
  destinations = DESTINATIONS,
}: {
  scheme?: 'light' | 'dark';
  inset: number;
  destinations?: Destination[];
}) {
  return (
    <View style={{ height: JUMP_ROW_HEIGHT }}>
      <JumpRowContent inset={inset} destinations={destinations} />
    </View>
  );
}

export function JumpRowContent({
  inset,
  destinations = DESTINATIONS,
  tileSize = SQUIRCLE_SIZE,
  surface = 'page',
}: {
  inset: number;
  destinations?: Destination[];
  tileSize?: number;
  /** Use a contrasting fill when embedded in a grouped list. */
  surface?: 'page' | 'grouped';
}) {
  const router = useRouter();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={[styles.row, { paddingHorizontal: inset }]}>
      {destinations.map((d) => (
        <Squircle
          key={d.id}
          label={d.label}
          icon={d.icon}
          count={d.count}
          tint={d.tint}
          size={tileSize}
          surface={surface}
          onPress={
            d.onPress ??
            (d.href ? () => router.push(d.href as Parameters<typeof router.push>[0]) : noop)
          }
        />
      ))}
    </ScrollView>
  );
}

/** Icon top-left, label bottom-left, same as iOS: the shape is what stops a row of these
 *  reading as a toolbar. */
function Squircle({
  label,
  icon,
  count,
  tint,
  size,
  onPress,
  surface,
}: {
  label: string;
  /** Optional because `Destination.icon` is typed from the SwiftUI `Image`'s `systemName`,
   *  which is itself optional. Every real destination sets one. */
  icon?: string;
  count?: number;
  tint?: string;
  size: number;
  onPress: () => void;
  surface: 'page' | 'grouped';
}) {
  const colors = useCardColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={count ? `${label}, ${count}` : label}
      android_ripple={{ color: colors.ripple }}
      style={[
        styles.tile,
        {
          width: size,
          height: size,
          backgroundColor: surface === 'grouped' ? colors.groupedBackground : colors.background,
        },
      ]}>
      <View style={styles.tileTop}>
        {icon ? <SfIcon name={icon} size={19} color={tint ?? colors.foreground} /> : <View />}
        {count ? (
          <Text style={[styles.count, { color: colors.muted }]}>{String(count)}</Text>
        ) : null}
      </View>
      {/* Shrink to fit rather than wrap, same as iOS: "Milestones" is a hair wider than a
          tile's inner width, and a second line pushes the icon row off the top. */}
      <Text
        style={[styles.label, { color: colors.foreground }]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A Destination sets `onPress` or `href`; the type allows neither, so this is the floor. */
function noop() {}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: SQUIRCLE_GAP, paddingVertical: 4 },
  tile: {
    borderRadius: SQUIRCLE_RADIUS,
    padding: SQUIRCLE_PADDING,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  tileTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  count: { fontSize: 15, fontWeight: '600' },
  label: { fontSize: 13, fontWeight: '600' },
});
