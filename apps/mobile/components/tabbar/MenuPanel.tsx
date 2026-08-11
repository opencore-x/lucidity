import { PanelBottom, Settings } from 'lucide-react-native';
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
import { useTabSlots, type TabDestination } from '@/hooks/useTabSlots';

/**
 * The panel the pill morphs into (GH #96). Ported from the reference, with our destinations.
 *
 * The list is not fixed and no longer has a fixed part: it is exactly the destinations that aren't
 * on the bar, which is what makes every arrangement in the editor safe — taking Code off the bar
 * puts it here, and putting Today on the bar takes it out of here. Nothing is ever unreachable and
 * nothing is ever in both places.
 *
 * Rows are pushed inside their stack rather than replacing it where they can be, so they keep a
 * working back button — the same way the Dashboard squircles reach them. The two are deliberately
 * duplicated: the squircles are the way in from the screen you land on, this is the way in from
 * anywhere else.
 *
 * Hooks still can't be called in a loop, so the shared values below are over-provisioned to
 * MAX_MENU_ITEMS and asserted against — a row without a value renders `undefined.get()` and
 * white-screens the whole app.
 */

/**
 * Ceiling on rows, and therefore on the shared values declared in MenuPanel.
 *
 * The real bound is the catalog minus the bar's minimum — ten destinations, at least two of which
 * are always slotted, so eight is the most this can ever hold. Ten gives two spare: the cost of an
 * unused `useSharedValue` is nothing, and the cost of one too few is a white screen with a stack
 * trace pointing at an animation file nowhere near the list you edited.
 *
 * This number must equal the count of `useSharedValue` calls below — raising it alone is what makes
 * the trap. Adding an eleventh destination to the catalog means adding a shared value here too.
 */
const MAX_MENU_ITEMS = 10;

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
  item: TabDestination;
  itemProgress: SharedValue<number>;
  isActive: boolean;
  onPress: (d: TabDestination) => void;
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
        scheduleOnRN(onPress, item);
      }),
    [onPress, item]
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
  onSelectDestination,
}: {
  menuProgress: SharedValue<number>;
  onNavigate: () => void;
  onSelectDestination: (d: TabDestination) => void;
}) {
  // The row for the page you're on gets the same selected background the tabs give the active
  // slot. Only ever matches a destination with a path of its own — the four that share the bare `/`
  // are on the bar or nowhere, and a row for one of them is by definition a place you aren't.
  const pathname = usePathname();
  const headerProgress = useSharedValue(0);
  // MAX_MENU_ITEMS of these, declared longhand because hooks can't be called in a loop. Spares are
  // free; a shortfall is a white screen.
  const item0 = useSharedValue(0);
  const item1 = useSharedValue(0);
  const item2 = useSharedValue(0);
  const item3 = useSharedValue(0);
  const item4 = useSharedValue(0);
  const item5 = useSharedValue(0);
  const item6 = useSharedValue(0);
  const item7 = useSharedValue(0);
  const item8 = useSharedValue(0);
  const item9 = useSharedValue(0);
  const itemProgresses = React.useMemo(
    () => [item0, item1, item2, item3, item4, item5, item6, item7, item8, item9],
    [item0, item1, item2, item3, item4, item5, item6, item7, item8, item9]
  );

  // Exactly what isn't on the bar, in catalog order — so the menu is a stable list to scan and a
  // row doesn't move because you reordered something else on the bar.
  const { overflow: menuItems } = useTabSlots();
  const itemCount = Math.min(menuItems.length, MAX_MENU_ITEMS);
  if (__DEV__ && menuItems.length > MAX_MENU_ITEMS) {
    console.warn(
      `[MenuPanel] ${menuItems.length} menu items but only ${MAX_MENU_ITEMS} progress values — ` +
        'raise MAX_MENU_ITEMS and add the useSharedValue calls, or the extra rows never animate in.'
    );
  }
  const wasOpen = useSharedValue(false);

  // Navigation itself belongs to LucidTabBar, which owns the tab navigator's state and so is the
  // only place that can switch a tab group by name. This just closes the panel and hands the
  // destination over, which is also what keeps a menu row and a slot behaving identically.
  const go = React.useCallback(
    (d: TabDestination) => {
      onNavigate();
      onSelectDestination(d);
    },
    [onNavigate, onSelectDestination]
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
        for (let i = 0; i < itemCount; i++) {
          itemProgresses[i]?.set(
            withDelay((i + 1) * STAGGER_IN_MS, withTiming(1, { duration: ITEM_IN_DURATION }))
          );
        }
      } else if (!goingUp && current < 0.95 && wasOpen.get()) {
        wasOpen.set(false);
        // Reverse order on the way out — bottom item leaves first.
        for (let i = 0; i < itemCount; i++) {
          itemProgresses[itemCount - 1 - i]?.set(
            withDelay(i * STAGGER_OUT_MS, withTiming(0, { duration: ITEM_OUT_DURATION }))
          );
        }
        headerProgress.set(
          withDelay(itemCount * STAGGER_OUT_MS, withTiming(0, { duration: ITEM_OUT_DURATION }))
        );
      }
    },
    // itemCount is a render value now — switching a tab off adds a row, and without this the
    // stagger would keep animating the count from the render that first mounted the panel.
    [itemCount]
  );

  // Neither of these is a destination in the catalog — they can't take a bar slot and can't be
  // moved out of this panel — so they navigate on their own rather than through `go`.
  const router = useRouter();
  const goTo = React.useCallback(
    (href: '/settings' | '/tab-bar') => {
      onNavigate();
      router.navigate(href);
    },
    [onNavigate, router]
  );

  // onFinalize for the same reason the rows use it — the pill's LongPress cancels these Taps rather
  // than letting them end.
  const settingsTap = React.useMemo(
    () => Gesture.Tap().onFinalize(() => scheduleOnRN(goTo, '/settings')),
    [goTo]
  );
  // The editor for this very panel, one tap from it. Buried in Settings it was three taps from the
  // thing it changes, and the arrangement is most obviously wrong at the moment you're looking at
  // the menu wondering why something you use daily is in here.
  const tabBarTap = React.useMemo(
    () => Gesture.Tap().onFinalize(() => scheduleOnRN(goTo, '/tab-bar')),
    [goTo]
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
        {/* Both actions share the trailing edge. The negative margins on each target overlap, so
            the gap is set here rather than by the row's `space-between`. */}
        <View style={styles.headerActions}>
          <GestureDetector gesture={tabBarTap}>
            <View
              style={styles.headerAction}
              accessibilityRole="link"
              accessibilityLabel="Edit tab bar">
              <PanelBottom size={20} color={COLORS.textPrimary} strokeWidth={2.5} />
            </View>
          </GestureDetector>
          <GestureDetector gesture={settingsTap}>
            <View
              style={styles.headerAction}
              accessibilityRole="link"
              accessibilityLabel="Settings">
              <Settings size={20} color={COLORS.textPrimary} strokeWidth={2.5} />
            </View>
          </GestureDetector>
        </View>
      </Animated.View>
      <Animated.View style={[styles.dividerContainer, headerStyle]}>
        <View style={styles.divider} />
      </Animated.View>
      {menuItems.slice(0, MAX_MENU_ITEMS).map((item, index) => (
        <MenuItem
          key={item.key}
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
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    // The targets below carry -12 margins, which would otherwise pull the two glyphs into each
    // other. 24 here is that 12 a side given back, so they sit a comfortable thumb apart.
    gap: 24,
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
