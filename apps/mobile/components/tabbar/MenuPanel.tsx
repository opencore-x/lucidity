import { Sun, Flag, NotebookText, type LucideIcon } from 'lucide-react-native';
import * as React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  interpolate,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useRouter } from 'expo-router';
import { MENU_ITEM_HEIGHT, COLORS } from './constants';

/**
 * The panel the pill morphs into (GH #96). Ported from the reference, with our destinations.
 *
 * These are routes inside the `(dashboard)` stack rather than tabs, so they're reached with a
 * push and keep a working back button — the same way the Dashboard squircles reach them. They're
 * deliberately duplicated: the squircles are the way in from the screen you land on, this is the
 * way in from anywhere else. Keep this list and `JumpRow`'s DESTINATIONS in step.
 *
 * The reference staggers a fixed seven items with seven separately-declared shared values,
 * because hooks can't be called in a loop. Ours does the same for three — if this list grows,
 * add a shared value here rather than reaching for a map.
 */

type MenuItemData = { icon: LucideIcon; label: string; href: string };

const MENU_ITEMS: MenuItemData[] = [
  { icon: Sun, label: 'Today', href: '/today' },
  { icon: Flag, label: 'Milestones', href: '/milestones' },
  { icon: NotebookText, label: 'Notes', href: '/notes' },
];

const STAGGER_IN_MS = 40;
const STAGGER_OUT_MS = 10;
const ITEM_IN_DURATION = 250;
const ITEM_OUT_DURATION = 80;

const MenuItem = React.memo(function MenuItem({
  item,
  itemProgress,
  onPress,
}: {
  item: MenuItemData;
  itemProgress: SharedValue<number>;
  onPress: (href: string) => void;
}) {
  const Icon = item.icon;

  const style = useAnimatedStyle(() => {
    const p = itemProgress.get();
    return { opacity: p, transform: [{ translateY: interpolate(p, [0, 1], [-10, 0]) }] };
  });

  return (
    <Animated.View style={style}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={item.label}
        onPress={() => onPress(item.href)}
        style={styles.menuItem}>
        <Icon size={20} color={COLORS.iconDefault} strokeWidth={2.5} />
        <Text style={styles.menuItemLabel}>{item.label}</Text>
      </Pressable>
    </Animated.View>
  );
});

export default function MenuPanel({
  menuProgress,
  onNavigate,
}: {
  menuProgress: SharedValue<number>;
  onNavigate: () => void;
}) {
  const router = useRouter();
  const headerProgress = useSharedValue(0);
  const item0 = useSharedValue(0);
  const item1 = useSharedValue(0);
  const item2 = useSharedValue(0);
  const itemProgresses = React.useMemo(() => [item0, item1, item2], [item0, item1, item2]);
  const wasOpen = useSharedValue(false);

  const go = React.useCallback(
    (href: string) => {
      onNavigate();
      router.push(href as Parameters<typeof router.push>[0]);
    },
    [onNavigate, router]
  );

  // Watches the parent's progress rather than taking an `open` prop, so the cascade starts as the
  // pill begins expanding rather than after it has finished.
  useAnimatedReaction(
    () => menuProgress.get(),
    (current, previous) => {
      const prev = previous ?? 0;
      const goingUp = current > prev;

      if (goingUp && current > 0.1 && !wasOpen.get()) {
        wasOpen.set(true);
        headerProgress.set(withTiming(1, { duration: ITEM_IN_DURATION }));
        itemProgresses[0].set(
          withDelay(1 * STAGGER_IN_MS, withTiming(1, { duration: ITEM_IN_DURATION }))
        );
        itemProgresses[1].set(
          withDelay(2 * STAGGER_IN_MS, withTiming(1, { duration: ITEM_IN_DURATION }))
        );
        itemProgresses[2].set(
          withDelay(3 * STAGGER_IN_MS, withTiming(1, { duration: ITEM_IN_DURATION }))
        );
      } else if (!goingUp && current < 0.95 && wasOpen.get()) {
        wasOpen.set(false);
        // Reverse order on the way out — bottom item leaves first.
        itemProgresses[2].set(
          withDelay(0 * STAGGER_OUT_MS, withTiming(0, { duration: ITEM_OUT_DURATION }))
        );
        itemProgresses[1].set(
          withDelay(1 * STAGGER_OUT_MS, withTiming(0, { duration: ITEM_OUT_DURATION }))
        );
        itemProgresses[0].set(
          withDelay(2 * STAGGER_OUT_MS, withTiming(0, { duration: ITEM_OUT_DURATION }))
        );
        headerProgress.set(
          withDelay(3 * STAGGER_OUT_MS, withTiming(0, { duration: ITEM_OUT_DURATION }))
        );
      }
    }
  );

  const containerStyle = useAnimatedStyle(() => {
    const p = menuProgress.get();
    return {
      opacity: p,
      transform: [
        { scale: interpolate(p, [0, 1], [0.8, 1]) },
        { translateY: interpolate(p, [0, 1], [-200, 0]) },
      ],
    };
  });

  const headerStyle = useAnimatedStyle(() => {
    const p = headerProgress.get();
    return { opacity: p, transform: [{ translateY: interpolate(p, [0, 1], [-10, 0]) }] };
  });

  return (
    <Animated.View style={[styles.container, containerStyle]} pointerEvents={'box-none'}>
      <Animated.View style={[styles.header, headerStyle]}>
        <Text style={styles.headerName}>Jump in</Text>
      </Animated.View>
      <Animated.View style={[styles.dividerContainer, headerStyle]}>
        <View style={styles.divider} />
      </Animated.View>
      {MENU_ITEMS.map((item, index) => (
        <MenuItem key={item.label} item={item} itemProgress={itemProgresses[index]} onPress={go} />
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 16,
    paddingHorizontal: 20,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 12,
  },
  headerName: {
    fontSize: 18,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  dividerContainer: {
    paddingBottom: 8,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.border,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    height: MENU_ITEM_HEIGHT,
    paddingHorizontal: 8,
    borderRadius: 12,
    gap: 14,
  },
  menuItemLabel: {
    fontSize: 16,
    fontWeight: '500',
    color: COLORS.textPrimary,
  },
});
