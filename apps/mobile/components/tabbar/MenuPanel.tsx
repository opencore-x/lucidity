import {
  Sun,
  Flag,
  FolderKanban,
  Mic,
  NotebookText,
  Settings,
  type LucideIcon,
} from 'lucide-react-native';
import * as React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import Animated, {
  interpolate,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { usePathname, useRouter } from 'expo-router';
import { MENU_ITEM_HEIGHT, COLORS } from './constants';

/**
 * The panel the pill morphs into (GH #96). Ported from the reference, with our destinations.
 *
 * Mostly routes inside the `(dashboard)` stack rather than tabs, so they're reached with a push
 * and keep a working back button — the same way the Dashboard squircles reach them. They're
 * deliberately duplicated: the squircles are the way in from the screen you land on, this is the
 * way in from anywhere else. This list is the superset — the squircle row is "tasks grouped by"
 * and so drops Notes, which lives here only.
 *
 * The reference staggers a fixed seven items with seven separately-declared shared values,
 * because hooks can't be called in a loop. Ours does the same for three — if this list grows,
 * add a shared value here rather than reaching for a map.
 */

type MenuItemData = { icon: LucideIcon; label: string; href: string };

const MENU_ITEMS: MenuItemData[] = [
  { icon: Sun, label: 'Today', href: '/today' },
  // Projects is menu-only since Chat took its tab slot, so this row is now the ONLY way to
  // reach it. It was already here, which is why removing the tab orphaned nothing.
  { icon: FolderKanban, label: 'Projects', href: '/projects' },
  { icon: Flag, label: 'Milestones', href: '/milestones' },
  { icon: NotebookText, label: 'Notes', href: '/notes' },
  { icon: Mic, label: 'Journal', href: '/journal' },
];

// The stagger below needs one SharedValue per row, and hooks can't be called in a loop over
// a runtime-length list — so the count is pinned here and asserted against the shared values
// created in MenuPanel. Adding a row without adding a value renders `undefined.get()` and
// white-screens the whole app.
const ITEM_COUNT = MENU_ITEMS.length;

const STAGGER_IN_MS = 40;
const STAGGER_OUT_MS = 10;
const ITEM_IN_DURATION = 250;
const ITEM_OUT_DURATION = 80;

const MenuItem = React.memo(function MenuItem({
  item,
  itemProgress,
  isActive,
  onPress,
}: {
  item: MenuItemData;
  itemProgress: SharedValue<number>;
  isActive: boolean;
  onPress: (href: string) => void;
}) {
  const Icon = item.icon;

  const style = useAnimatedStyle(() => {
    const p = itemProgress.get();
    return { opacity: p, transform: [{ translateY: interpolate(p, [0, 1], [-10, 0]) }] };
  });

  // A gesture-handler Tap rather than a Pressable, and it commits from `onFinalize` rather than
  // `onEnd` — both for the same reason.
  //
  // The pill above composes a 0ms LongPress with its pan so the pressed state registers before
  // the pan clears its minimum distance, and that LongPress spans the whole pill, including this
  // panel once it has expanded. It wins the touch. A Pressable never fires at all, and a Tap
  // gets cancelled rather than ending — so `onEnd` doesn't run either, and the row looks dead
  // while the pill's own glow still animates under your finger.
  //
  // `onFinalize` runs whether the gesture succeeded or was cancelled out from under it, which is
  // the same reason TabIcon commits there. The cost is that a drag starting on a row and ending
  // elsewhere still navigates; that's the trade the reference makes for the tab slots too.
  const tap = React.useMemo(
    () =>
      Gesture.Tap().onFinalize(() => {
        scheduleOnRN(onPress, item.href);
      }),
    [onPress, item.href]
  );

  return (
    <GestureDetector gesture={tap}>
      <Animated.View
        accessibilityRole="link"
        accessibilityLabel={item.label}
        accessibilityState={{ selected: isActive }}
        style={[styles.menuItem, isActive && styles.menuItemActive, style]}>
        <Icon size={20} color={COLORS.iconDefault} strokeWidth={2.5} />
        <Text style={styles.menuItemLabel}>{item.label}</Text>
      </Animated.View>
    </GestureDetector>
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
  // The row for the page you're on gets the same selected background the tabs give the active
  // slot. Projects matches on its own tab's path too, so opening the menu there marks it just like
  // the menu-only destinations.
  const pathname = usePathname();
  const headerProgress = useSharedValue(0);
  const item0 = useSharedValue(0);
  const item1 = useSharedValue(0);
  const item2 = useSharedValue(0);
  const item3 = useSharedValue(0);
  const item4 = useSharedValue(0);
  const itemProgresses = React.useMemo(
    () => [item0, item1, item2, item3, item4],
    [item0, item1, item2, item3, item4]
  );
  if (__DEV__ && itemProgresses.length < ITEM_COUNT) {
    console.warn(
      `[MenuPanel] ${ITEM_COUNT} menu items but ${itemProgresses.length} progress values — ` +
        'add a useSharedValue for the new row.'
    );
  }
  const wasOpen = useSharedValue(false);

  const go = React.useCallback(
    (href: string) => {
      onNavigate();
      // A menu is a set of destinations, not a drill-down, so `push` was wrong twice over: the row
      // for the screen you're already on pushed a second copy of it, and hopping Today → Notes →
      // Today stacked three deep. Either way back needed as many presses as you'd made hops, which
      // reads as the button being dead. `navigate` pops to an existing entry instead.
      if (pathname === href) return;
      router.navigate(href as Parameters<typeof router.navigate>[0]);
    },
    [onNavigate, router, pathname]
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
        // Looped rather than unrolled so the cascade tracks MENU_ITEMS instead of needing
        // a hand-written line per row.
        for (let i = 0; i < ITEM_COUNT; i++) {
          itemProgresses[i]?.set(
            withDelay((i + 1) * STAGGER_IN_MS, withTiming(1, { duration: ITEM_IN_DURATION }))
          );
        }
      } else if (!goingUp && current < 0.95 && wasOpen.get()) {
        wasOpen.set(false);
        // Reverse order on the way out — bottom item leaves first.
        for (let i = 0; i < ITEM_COUNT; i++) {
          itemProgresses[ITEM_COUNT - 1 - i]?.set(
            withDelay(i * STAGGER_OUT_MS, withTiming(0, { duration: ITEM_OUT_DURATION }))
          );
        }
        headerProgress.set(
          withDelay(ITEM_COUNT * STAGGER_OUT_MS, withTiming(0, { duration: ITEM_OUT_DURATION }))
        );
      }
    }
  );

  // onFinalize for the same reason the rows use it — the pill's LongPress cancels this Tap rather
  // than letting it end.
  const settingsTap = React.useMemo(
    () =>
      Gesture.Tap().onFinalize(() => {
        scheduleOnRN(go, '/settings');
      }),
    [go]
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
        {/* Deliberately not the Dashboard squircle row's heading — the same word on both surfaces
            reads as one duplicated thing rather than two ways in. */}
        <Text style={styles.headerName}>Menu</Text>
        <GestureDetector gesture={settingsTap}>
          <View style={styles.headerAction} accessibilityRole="link" accessibilityLabel="Settings">
            <Settings size={20} color={COLORS.textPrimary} strokeWidth={2.5} />
          </View>
        </GestureDetector>
      </Animated.View>
      <Animated.View style={[styles.dividerContainer, headerStyle]}>
        <View style={styles.divider} />
      </Animated.View>
      {MENU_ITEMS.map((item, index) => (
        <MenuItem
          key={item.label}
          item={item}
          itemProgress={itemProgresses[index]}
          isActive={pathname === item.href}
          onPress={go}
        />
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
    // Match the rows' horizontal inset so the "Menu" title lines up with the row icons (and the
    // gear with the rows' right edge).
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  headerName: {
    fontSize: 18,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  // Padded out beyond the glyph so the touch target clears 44pt without the icon looking large.
  headerAction: {
    padding: 12,
    margin: -12,
  },
  dividerContainer: {
    paddingHorizontal: 16,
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
    paddingHorizontal: 16,
    // Half the row height, so the selected fill is a capsule with fully-curved ends rather than a
    // box with small corners. The extra horizontal padding keeps the icon off the rounded edge.
    borderRadius: MENU_ITEM_HEIGHT / 2,
    gap: 14,
  },
  // Same fill the pill puts behind the active tab (COLORS.surfaceHover), so "you are here" reads
  // the same on both surfaces.
  menuItemActive: {
    backgroundColor: COLORS.surfaceHover,
  },
  menuItemLabel: {
    fontSize: 16,
    fontWeight: '500',
    color: COLORS.textPrimary,
  },
});
