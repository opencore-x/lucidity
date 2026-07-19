import * as React from 'react';
import { View, Pressable, Text, StyleSheet, useWindowDimensions } from 'react-native';
import { BlurView } from 'expo-blur';
import { useRouter } from 'expo-router';
import { TabBarIcon, type IconName } from './TabBarIcon';
import {
  BAR_BOTTOM_MARGIN,
  BAR_RESERVED,
  GAP,
  MENU_ITEM_HEIGHT,
  MENU_RADIUS,
  barWidth,
} from './geometry';
import { COLORS } from '@/lib/theme';
import { FONTS } from '@/lib/fonts';

/**
 * The bar's overflow menu (GH #96).
 *
 * Holds the destinations that don't earn a slot in the pill. This is the affordance the native
 * bar had no answer for — `UITabBar`'s overflow is a "More" tab that pushes a plain table view,
 * and there's no popup or expand in the API at all. Being able to reach these from the bar rather
 * than only from the Dashboard is a large part of why the bar is hand-rolled.
 *
 * Rendered as a sibling of `<Tabs>` rather than a child of the bar, so its dismiss backdrop can
 * cover the whole screen. Inside the bar it would be clipped to the bar's own absolute box.
 *
 * These are routes inside the `(dashboard)` stack, not tabs, so they're reached with a push and
 * keep a working back button — the same way the Dashboard squircles used to reach them.
 */

type Destination = { id: string; label: string; icon: IconName; href: string };

const DESTINATIONS: Destination[] = [
  { id: 'today', label: 'Today', icon: 'sun.max.fill', href: '/today' },
  { id: 'milestones', label: 'Milestones', icon: 'flag.fill', href: '/milestones' },
  { id: 'notes', label: 'Notes', icon: 'note.text', href: '/notes' },
];

export function TabBarMenu({
  open,
  onClose,
  insets,
  scheme,
}: {
  open: boolean;
  onClose: () => void;
  insets: { bottom: number };
  scheme: 'light' | 'dark';
}) {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const total = barWidth(width);

  if (!open) return null;

  const go = (href: string) => {
    onClose();
    router.push(href as Parameters<typeof router.push>[0]);
  };

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Pressable
        accessibilityLabel="Dismiss menu"
        style={StyleSheet.absoluteFill}
        onPress={onClose}
      />
      <View
        style={[
          styles.panel,
          {
            width: total,
            left: (width - total) / 2,
            bottom: insets.bottom + BAR_RESERVED + BAR_BOTTOM_MARGIN + GAP,
          },
        ]}>
        <BlurView
          intensity={80}
          tint={scheme === 'dark' ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight'}
          style={styles.blur}>
          {DESTINATIONS.map((d) => (
            <Pressable
              key={d.id}
              accessibilityRole="link"
              accessibilityLabel={d.label}
              onPress={() => go(d.href)}
              style={styles.item}>
              <TabBarIcon
                name={d.icon}
                size={18}
                color={COLORS[scheme].foreground}
                scheme={scheme}
              />
              <Text style={[styles.label, { color: COLORS[scheme].foreground }]}>{d.label}</Text>
            </Pressable>
          ))}
        </BlurView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    position: 'absolute',
    borderRadius: MENU_RADIUS,
    overflow: 'hidden',
  },
  blur: {
    paddingVertical: 12,
  },
  item: {
    height: MENU_ITEM_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 22,
  },
  label: {
    fontFamily: FONTS.medium,
    fontSize: 16,
  },
});
