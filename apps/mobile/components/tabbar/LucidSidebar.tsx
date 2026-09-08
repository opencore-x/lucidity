import * as React from 'react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { BackHandler, Pressable, StyleSheet, View } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import {
  cancelAnimation,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { ChevronsLeftRight } from 'lucide-react-native';
import { usePathname } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/js-tabs';

import { useTabSlots } from '@/hooks/useTabSlots';
import GlassMaterial from './GlassMaterial';
import { LucidCapsule } from './LucidCapsule';
import SidebarRail, { type RailTab } from './SidebarRail';
import { selectionTick } from './haptics';
import { findDestination, useDestinationNavigator } from './navigation';
import { RAIL_WIDTH, computeRailGeometry, type RailGeometry } from './railGeometry';
import {
  ACCESSORY_HEIGHT,
  SPRING_BOUNCY,
  SPRING_MENU_CLOSE,
  SPRING_MENU_OPEN,
  TAB_BAR_GAP,
  TAB_BAR_HORIZONTAL_PADDING,
} from './theme';

/**
 * The trigger row. Not a destination — it widens the rail so every icon gets a name beside it.
 *
 * A double chevron pointing outward, the same glyph the bar's trigger wears rotated a quarter
 * turn: on the bar up expands and down collapses, here it is left and right. The bar's chevron
 * opens a panel of the destinations it could not fit; the rail fits all of them already, so its
 * chevron does the other useful thing.
 */
const TRIGGER_TAB: RailTab = { icon: ChevronsLeftRight, label: 'Labels' };

/** How far right you have to drag before the rail takes it as "open me" — the mirror of the bar's
 *  MENU_DRAG_THRESHOLD, positive because this axis runs the other way. */
const RAIL_DRAG_THRESHOLD = 50;

/**
 * The wide-screen chrome: a glass rail down the leading edge, with Lucid's capsule under it.
 *
 * The same design as `LucidTabBar` laid out along the other axis, not a different one. What makes
 * it markedly simpler is that a rail has room for every destination: there is no overflow, so no
 * chevron trigger, no menu panel to morph into, and no dismiss backdrop, which is most of what the
 * bar's length is. The parts that carry the identity are shared outright rather than
 * reimplemented: the glass, the glow, the deformation, the capsule, and the navigation.
 *
 * The rail shows everything, so the tab-bar editor means ORDER here rather than membership. That
 * falls out of concatenating the person's arrangement with the rest of the catalog, and it means
 * an arrangement made on a phone still reads the way they meant it on a tablet.
 */
export function LucidSidebar({
  state,
  navigation,
  insets,
  showLucid,
  onLucidPress,
  stopAction,
  accessory,
}: Pick<BottomTabBarProps, 'state' | 'navigation'> & {
  insets: { top: number; left: number };
  showLucid: boolean;
  onLucidPress: () => void;
  stopAction?: (() => void) | null;
  accessory?: ReactNode;
}) {
  const pathname = usePathname();
  const { destinations, overflow } = useTabSlots();

  // Their order, then everything else in catalog order. The bar splits these into slots and an
  // overflow menu; the rail has room for the lot, so the split only decides what comes first.
  const railDestinations = useMemo(() => [...destinations, ...overflow], [destinations, overflow]);
  // `null` is the trigger, leading. Same shape as the bar's slot list, so the geometry reads the
  // same way — the difference is only where the trigger sits and that nothing is hidden behind it.
  const slots = useMemo(() => [null, ...railDestinations.map((d) => d.key)], [railDestinations]);
  const geometry = useMemo(() => computeRailGeometry(slots), [slots]);
  const tabs = useMemo<RailTab[]>(
    () => [TRIGGER_TAB, ...railDestinations.map((d) => ({ icon: d.icon, label: d.label }))],
    [railDestinations]
  );

  const activeName = state.routes[state.index]?.name;
  // Offset by the trigger, which holds slot 0 and is never a destination.
  const found = findDestination(pathname, activeName, railDestinations);
  const activeTab = found < 0 ? -1 : found + 1;

  const expandProgress = useSharedValue(0);
  // Where the expansion is *heading*, as opposed to where the spring currently is. Every
  // open/closed decision reads this; `expandProgress` is for drawing only. Branching on the
  // animated value is what let two toggles inside one animation both see the old number and both
  // re-open, leaving the dismiss backdrop mounted over a screen that then responded to nothing.
  const expandTarget = useSharedValue(0);
  // Drives the dismiss backdrop, so it has to be React state rather than only a shared value.
  const [isExpanded, setIsExpanded] = useState(false);

  const toggleExpand = useCallback(() => {
    const opening = expandTarget.get() < 0.5;
    expandTarget.set(opening ? 1 : 0);
    cancelAnimation(expandProgress);
    expandProgress.set(withSpring(opening ? 1 : 0, opening ? SPRING_MENU_OPEN : SPRING_MENU_CLOSE));
    setIsExpanded(opening);
  }, [expandProgress, expandTarget]);

  const collapse = useCallback(() => {
    expandTarget.set(0);
    cancelAnimation(expandProgress);
    expandProgress.set(withSpring(0, SPRING_MENU_CLOSE));
    setIsExpanded(false);
  }, [expandProgress, expandTarget]);

  // `collapse` runs ahead of every early return inside the navigator, which is what stops a
  // destination picked from the expanded rail leaving the screen-tall backdrop over the screen it
  // just navigated to.
  const goToDestination = useDestinationNavigator({
    state,
    navigation,
    onBeforeNavigate: collapse,
  });
  const setActiveTab = useCallback(
    (index: number) => {
      if (index === geometry.triggerIndex) {
        toggleExpand();
        return;
      }
      const d = railDestinations[index - 1];
      if (d) goToDestination(d);
    },
    [railDestinations, goToDestination, geometry.triggerIndex, toggleExpand]
  );

  // Android's back gesture should collapse the rail before it unwinds navigation — an open overlay
  // that a back press ignores reads as the app being stuck. Returning true swallows the event so
  // it doesn't also pop a screen. No-op on iOS, where BackHandler never fires.
  useEffect(() => {
    if (!isExpanded) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      collapse();
      return true;
    });
    return () => sub.remove();
  }, [isExpanded, collapse]);

  const gestures = useRailGestures(setActiveTab, expandTarget, toggleExpand, geometry);

  // The 0ms long-press latches a hovered slot the instant you touch down, including a touch that
  // lands on the expanded rail. Left stale it suppresses the active row's highlight, so clear it
  // whenever the rail settles closed.
  useEffect(() => {
    if (!isExpanded) gestures.hoveredTab.set(-1);
  }, [isExpanded, gestures.hoveredTab]);

  const stopping = stopAction != null;

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.wrap,
        // Anchored under the status bar and inside the safe area, which on a landscape tablet is
        // a real left inset rather than zero.
        {
          top: insets.top + TAB_BAR_HORIZONTAL_PADDING,
          left: insets.left + TAB_BAR_HORIZONTAL_PADDING,
        },
        // Only while expanded, so the rail doesn't sit under a full-screen box the rest of the
        // time and steal touches from whatever is behind it.
        isExpanded && styles.expandedWrap,
      ]}>
      {isExpanded ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Collapse sidebar"
          // Cancels the wrap's own offset, or the backdrop leaves a live strip along the top and
          // leading edges — the same correction the bar's backdrop makes for its padding.
          style={[
            StyleSheet.absoluteFill,
            {
              marginTop: -(insets.top + TAB_BAR_HORIZONTAL_PADDING),
              marginLeft: -(insets.left + TAB_BAR_HORIZONTAL_PADDING),
            },
          ]}
          onPress={collapse}
        />
      ) : null}
      <SidebarRail
        tabs={tabs}
        activeTab={activeTab}
        triggerIndex={geometry.triggerIndex}
        onTabPress={setActiveTab}
        slotCenterYs={geometry.centerYs}
        railHeight={geometry.railHeight}
        expandProgress={expandProgress}
        panGesture={gestures.panGesture}
        railPressed={gestures.railPressed}
        overflowX={gestures.overflowX}
        overflowY={gestures.overflowY}
        touchX={gestures.touchX}
        touchY={gestures.touchY}
        glowProgress={gestures.glowProgress}
        hoveredTab={gestures.hoveredTab}
      />

      {/* Directly under the rail rather than pinned to the bottom of the screen: on the bar these
          two sit side by side as twins, and splitting them to opposite ends of a tablet would read
          as two unrelated controls. `useChromeMode` guarantees the pair fits before a rail is
          chosen at all, so there is no arrangement where this runs off the bottom edge. */}
      {showLucid || stopping ? (
        <View style={styles.capsule}>
          <LucidCapsule onLucidPress={onLucidPress} stopAction={stopAction} />
        </View>
      ) : null}

      {/* Wider than the rail on purpose. It renders a line of text, which a 56pt column cannot
          hold, and nothing about a floating glass capsule requires it to match the column it hangs
          under. Its `Host` needs a definite width and a short fixed height or the line overflows. */}
      {accessory ? (
        <GlassMaterial borderRadius={ACCESSORY_HEIGHT / 2} style={styles.accessory}>
          {accessory}
        </GlassMaterial>
      ) : null}
    </View>
  );
}

/**
 * Drag-down-the-rail, deformation and the expand pull. The vertical mirror of `usePillGestures`.
 *
 * Same three jobs and the same latching, with the axes swapped: the bar hit-tests x against slot
 * starts and watches y overflow for the menu pull, the rail hit-tests y and watches x. The
 * threshold is positive here because the rail opens to the RIGHT, where the bar's is negative
 * because its panel opens upward.
 */
function useRailGestures(
  setActiveTab: (index: number) => void,
  expandTarget: SharedValue<number>,
  toggleExpand: () => void,
  geometry: RailGeometry
) {
  const { triggerIndex, slotCount, starts: slotStarts, railHeight } = geometry;
  const railPressed = useSharedValue(0);
  const overflowX = useSharedValue(0);
  const overflowY = useSharedValue(0);
  const touchX = useSharedValue(RAIL_WIDTH / 2);
  const touchY = useSharedValue(0);
  const glowProgress = useSharedValue(0);
  const hoveredTab = useSharedValue(-1);
  const expandTriggeredByDrag = useSharedValue(false);
  const pendingTab = useSharedValue(-1);

  const applyPendingTab = useCallback(() => {
    const tab = pendingTab.get();
    if (tab >= 0) {
      setActiveTab(tab);
      pendingTab.set(-1);
    }
  }, [setActiveTab, pendingTab]);

  // Walked backwards for the same reason the bar walks its starts backwards: the last slot then
  // absorbs the trailing padding, so nothing inside the glass is dead to a drag.
  const detectAnySlot = useCallback(
    (y: number) => {
      'worklet';
      if (y < 0 || y > railHeight) return -1;
      for (let i = slotCount - 1; i >= 0; i--) {
        if (y >= slotStarts[i]) return i;
      }
      return -1;
    },
    [slotCount, slotStarts, railHeight]
  );

  const panGesture = useMemo(() => {
    // 0ms long press catches the pressed state before the pan clears its minimum distance. Safe to
    // compose here because the rows use gesture-handler Taps rather than Pressables — a LongPress
    // over the rail would swallow Pressable touches.
    const longPress = Gesture.LongPress()
      .minDuration(0)
      .onStart((e) => {
        cancelAnimation(overflowX);
        cancelAnimation(overflowY);
        cancelAnimation(glowProgress);
        touchX.set(e.x);
        touchY.set(e.y);
        railPressed.set(withTiming(1, { duration: 80 }));
        glowProgress.set(1);
        hoveredTab.set(detectAnySlot(e.y));
      });

    const pan = Gesture.Pan()
      .minDistance(10)
      .onStart((e) => {
        cancelAnimation(overflowX);
        cancelAnimation(overflowY);
        cancelAnimation(glowProgress);
        touchX.set(e.x);
        touchY.set(e.y);
        railPressed.set(withTiming(1, { duration: 80 }));
        glowProgress.set(1);
      })
      .onUpdate((e) => {
        touchX.set(e.x);
        touchY.set(e.y);

        let ovX = 0;
        if (e.x < 0) ovX = e.x;
        else if (e.x > RAIL_WIDTH) ovX = e.x - RAIL_WIDTH;

        let ovY = 0;
        if (e.y < 0) ovY = e.y;
        else if (e.y > railHeight) ovY = e.y - railHeight;

        overflowX.set(ovX);
        overflowY.set(ovY);

        // Latched: once the drag has become an expand pull, dragging back left doesn't silently
        // turn it into a destination switch.
        if (ovX > RAIL_DRAG_THRESHOLD && !expandTriggeredByDrag.get() && expandTarget.get() < 0.5) {
          expandTriggeredByDrag.set(true);
          hoveredTab.set(-1);
          scheduleOnRN(toggleExpand);
          scheduleOnRN(selectionTick);
          overflowX.set(withSpring(0, SPRING_BOUNCY));
          overflowY.set(withSpring(0, SPRING_BOUNCY));
          railPressed.set(withTiming(0, { duration: 150 }));
          return;
        }

        if (expandTriggeredByDrag.get()) return;

        if (ovX === 0 && ovY === 0) {
          const next = detectAnySlot(e.y);
          if (next !== hoveredTab.get()) {
            hoveredTab.set(next);
            scheduleOnRN(selectionTick);
          }
        } else if (hoveredTab.get() !== -1) {
          hoveredTab.set(-1);
        }
      })
      .onEnd(() => {
        const wasDragExpand = expandTriggeredByDrag.get();
        expandTriggeredByDrag.set(false);

        const commitTab = hoveredTab.get();
        railPressed.set(withTiming(0, { duration: 150 }));
        glowProgress.set(withTiming(2, { duration: 300 }));
        overflowX.set(withSpring(0, SPRING_BOUNCY));
        overflowY.set(withSpring(0, SPRING_BOUNCY));

        // Once expanded, the rows own their own taps and the backdrop owns everything else. This
        // pan still spans the widened glass, so committing a latched slot from here would navigate
        // to a row nobody aimed at.
        if (wasDragExpand || expandTarget.get() > 0.5) {
          hoveredTab.set(-1);
          return;
        }

        if (commitTab >= 0 && commitTab !== triggerIndex) {
          pendingTab.set(commitTab);
          scheduleOnRN(applyPendingTab);
          scheduleOnRN(selectionTick);
        } else {
          hoveredTab.set(-1);
          if (commitTab === triggerIndex) {
            scheduleOnRN(toggleExpand);
            scheduleOnRN(selectionTick);
          }
        }
      });

    return Gesture.Simultaneous(longPress, pan);
  }, [
    overflowX,
    overflowY,
    touchX,
    touchY,
    railPressed,
    glowProgress,
    hoveredTab,
    expandTriggeredByDrag,
    detectAnySlot,
    expandTarget,
    toggleExpand,
    pendingTab,
    applyPendingTab,
    triggerIndex,
    railHeight,
  ]);

  return {
    railPressed,
    overflowX,
    overflowY,
    touchX,
    touchY,
    glowProgress,
    hoveredTab,
    panGesture,
  };
}

const ACCESSORY_WIDTH = 280;

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    alignItems: 'flex-start',
  },
  // Grows to cover the screen only while expanded, so the dismiss backdrop has something to fill.
  expandedWrap: {
    right: 0,
    bottom: 0,
  },
  capsule: {
    marginTop: TAB_BAR_GAP,
  },
  accessory: {
    width: ACCESSORY_WIDTH,
    height: ACCESSORY_HEIGHT,
    marginTop: TAB_BAR_GAP,
  },
});
