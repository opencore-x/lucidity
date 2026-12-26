import * as React from 'react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { BackHandler, Pressable, StyleSheet, View } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { ChevronUp, type LucideIcon } from 'lucide-react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useTabSlots, type TabDestination } from '@/hooks/useTabSlots';
import { findDestination, tabPath, useDestinationNavigator } from './navigation';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { tabBarHiddenDuringScroll, useTabBarStore } from '@/stores/tabBarStore';
import GlassMaterial from './GlassMaterial';
import MenuPanel from './MenuPanel';
import TabBarPill, { type PillTab } from './TabBarPill';
import { LucidCapsule } from './LucidCapsule';
import { selectionTick } from './haptics';
import {
  LUCID_BUTTON_SIZE,
  PILL_BORDER_RADIUS,
  PILL_HEIGHT,
  SPRING_BOUNCY,
  SPRING_MENU_CLOSE,
  SPRING_MENU_OPEN,
  TAB_BAR_GAP,
  TAB_BAR_HORIZONTAL_PADDING,
  ACCESSORY_HEIGHT,
} from './theme';
import {
  MENU_DRAG_THRESHOLD,
  useBarMetrics,
  TAB_BAR_BOTTOM_PADDING,
  TABS_START,
  type SlotGeometry,
  BAR_SAFE_AREA_OVERLAP,
} from './barGeometry';

/**
 * In dark appearance the open fan dims the screen from the bottom up, strongest behind the bar and
 * the lower items and clear across the top 20%. Light screens stay clear. Locations run from the
 * bottom edge, and the fan and bar draw above the scrim at full strength.
 */
export const MENU_SCRIM_GRADIENT = {
  colors: ['rgba(0,0,0,0.74)', 'rgba(0,0,0,0.66)', 'rgba(0,0,0,0.4)', 'rgba(0,0,0,0)'],
  locations: [0, 0.35, 0.6, 0.8],
} as const;
const SCRIM_START = { x: 0.5, y: 1 };
const SCRIM_END = { x: 0.5, y: 0 };

/** The compact bar stays anchored while overflow destinations fan out above More. */
const CIRCLE_TAB: PillTab = { icon: ChevronUp, label: 'More' };

/**
 * Which slot the bar should light, given where you're standing.
 *
 * The matching rule itself is shared with the rail (`findDestination`); what is the bar's own is
 * the answer for a destination that is not on it. The circle takes that case — it wears that
 * destination's icon and the highlight, so the bar always says where you are rather than lighting
 * nothing (or, worse, lighting the tab you drilled out of).
 *
 * On/off-bar is decided by position in the concatenation rather than by searching twice; see
 * `findDestination` for why the two are equivalent.
 */
function resolveActiveSlot(
  pathname: string,
  activeName: string | undefined,
  onBar: readonly TabDestination[],
  offBar: readonly TabDestination[],
  circleIndex: number
): { activeTab: number; overflowIcon?: LucideIcon } {
  const found = findDestination(pathname, activeName, [...onBar, ...offBar]);
  if (found < 0) return { activeTab: circleIndex };
  if (found < onBar.length) return { activeTab: found };
  return {
    activeTab: circleIndex,
    overflowIcon: offBar[found - onBar.length]?.icon,
  };
}

export function LucidTabBar({
  state,
  navigation,
  insets,
  showLucid,
  onLucidPress,
  stopAction,
  accessory,
  showAllDestinations = false,
}: Pick<BottomTabBarProps, 'state' | 'navigation'> & {
  insets: { bottom: number };
  showLucid: boolean;
  onLucidPress: () => void;
  /**
   * Cut the focused chat's streaming reply short. Non-null → the capsule becomes a red stop button
   * for as long as the turn runs, and reverts to the Lucid mark when it settles (see
   * `stores/chatStopStore.ts` for why the bar owns this).
   */
  stopAction?: (() => void) | null;
  accessory?: ReactNode;
  showAllDestinations?: boolean;
}) {
  const menuProgress = useSharedValue(0);
  // Where the menu is *heading* (0 closed, 1 open), as opposed to where the spring currently is.
  // Every open/closed decision reads this; `menuProgress` is for drawing only.
  const menuTarget = useSharedValue(0);
  // Drives the dismiss backdrop, so it has to be React state rather than only a shared value.
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  // Full focused path (`/notes`), not just the top-level tab name — the menu-only destinations are
  // pushed inside the dashboard stack, so the tab name alone can't tell them apart from Dash.
  const pathname = tabPath(state);

  // Which slots are on the bar, and the geometry that follows from how many there are. Everything
  // downstream, including glow seeding and drag hit-testing, reads this rather than a
  // module constant, because the bar is whatever arrangement the person chose.
  const { destinations, geometry, overflow } = useTabSlots(showAllDestinations);
  const { circleIndex, centerXs: slotCenterXs, pillWidth } = geometry;
  const expandedBarStyle = showAllDestinations
    ? {
        width: pillWidth + TAB_BAR_GAP + LUCID_BUTTON_SIZE,
        alignSelf: 'center' as const,
      }
    : undefined;
  // Only the backdrop's height is needed here; the pill's width arrives already baked into the
  // geometry above, so there is one live-width path rather than two that can disagree.
  const { backdropHeight } = useBarMetrics();
  const tabs = React.useMemo<PillTab[]>(
    () => [
      ...destinations.map((d) => ({ icon: d.icon, label: d.label })),
      ...(circleIndex >= 0 ? [CIRCLE_TAB] : []),
    ],
    [destinations, circleIndex]
  );

  const activeName = state.routes[state.index]?.name;
  const { activeTab, overflowIcon } = resolveActiveSlot(
    pathname,
    activeName,
    destinations,
    overflow,
    circleIndex
  );

  const toggleMenu = useCallback(() => {
    // Read the *target*, never `menuProgress` — that's a spring in flight, so two toggles landing
    // inside one animation (the chevron's Tap and the pan's onEnd both fire for a sloppy tap) each
    // saw the old value and both re-opened, leaving `isMenuOpen` true with the backdrop up.
    const opening = menuTarget.get() < 0.5;
    menuTarget.set(opening ? 1 : 0);
    cancelAnimation(menuProgress);
    menuProgress.set(withSpring(opening ? 1 : 0, opening ? SPRING_MENU_OPEN : SPRING_MENU_CLOSE));
    setIsMenuOpen(opening);
  }, [menuProgress, menuTarget]);

  const closeMenu = useCallback(() => {
    menuTarget.set(0);
    cancelAnimation(menuProgress);
    menuProgress.set(withSpring(0, SPRING_MENU_CLOSE));
    setIsMenuOpen(false);
  }, [menuProgress, menuTarget]);

  // A wider layout has direct destinations and no fan trigger.
  useEffect(() => {
    if (circleIndex >= 0) return;
    const frame = requestAnimationFrame(closeMenu);
    return () => cancelAnimationFrame(frame);
  }, [circleIndex, closeMenu]);

  // `closeMenu` is the bar's `onBeforeNavigate`: it runs ahead of every early return inside the
  // navigator, which is what stops a destination committed by the pill's pan from leaving the
  // screen-tall dismiss backdrop mounted over the screen it just navigated to.
  const goToDestination = useDestinationNavigator({
    navigation,
    onBeforeNavigate: closeMenu,
  });

  const setActiveTab = useCallback(
    (index: number) => {
      const d = destinations[index];
      if (d) goToDestination(d);
    },
    [destinations, goToDestination]
  );

  // Android's back gesture should dismiss the menu before it unwinds navigation — an open
  // overlay that a back press ignores reads as the app being stuck. Returning true swallows the
  // event so it doesn't also pop a screen. No-op on iOS, where BackHandler never fires.
  useEffect(() => {
    if (!isMenuOpen) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      closeMenu();
      return true;
    });
    return () => sub.remove();
  }, [isMenuOpen, closeMenu]);

  // Follows the fan in, or appears at once when motion is reduced, as the fan's items do.
  const reducedMotion = useReducedMotion();
  const dimmed = useColorScheme().colorScheme === 'dark';
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: reducedMotion ? 1 : interpolate(menuProgress.get(), [0, 1], [0, 1], 'clamp'),
  }));

  const pillAnimatedStyle = useAnimatedStyle(() => ({
    width: pillWidth,
    height: PILL_HEIGHT,
    marginRight: TAB_BAR_GAP,
    borderRadius: PILL_BORDER_RADIUS,
  }));

  const gestures = usePillGestures(setActiveTab, menuTarget, toggleMenu, geometry);

  const stopping = stopAction != null;

  // A completed navigation must not leave a drag highlight covering the selected slot.
  useEffect(() => {
    if (!isMenuOpen) gestures.hoveredTab.set(-1);
  }, [isMenuOpen, gestures.hoveredTab, activeTab]);

  const accessoryStyle = useAnimatedStyle(() => {
    const mp = menuProgress.get();
    return {
      opacity: interpolate(mp, [0, 0.3], [1, 0], 'clamp'),
      height: interpolate(mp, [0, 0.3], [ACCESSORY_HEIGHT + TAB_BAR_GAP, 0], 'clamp'),
    };
  });

  // Scroll-minimize, asked for through `tabBarStore` by whichever surface is scrolling (the chat).
  // iOS 26 does this for a real UITabBar; ours is a sibling view of every scene, so the travel is
  // computed rather than granted — the whole stack (accessory, pill, Lucid capsule) plus the bottom
  // padding it floats on, and a little slack so the glass edge clears instead of parking flush.
  //
  // Stop pins the bar on other surfaces. Selectable iPhone Code explicitly hides the whole bar
  // during a drag and restores it when scrolling settles.
  const hidden =
    useTabBarStore((s) => tabBarHiddenDuringScroll(s, stopping)) && !showAllDestinations && !isMenuOpen;
  const hideProgress = useSharedValue(0);
  const barTravel =
    (accessory ? ACCESSORY_HEIGHT + TAB_BAR_GAP : 0) +
    PILL_HEIGHT +
    Math.max(0, insets.bottom + TAB_BAR_BOTTOM_PADDING - BAR_SAFE_AREA_OVERLAP) +
    8;
  useEffect(() => {
    // Out a touch quicker than it comes back: leaving should feel like getting out of the way,
    // returning like settling.
    hideProgress.set(withTiming(hidden ? 1 : 0, { duration: hidden ? 200 : 260 }));
  }, [hidden, hideProgress]);
  // Any navigation reveals it again. A scroll that ends in a push (tapping through mid-coast) never
  // reports its closing `idle`, which would otherwise strand the bar off-screen on the next screen.
  useEffect(() => {
    useTabBarStore.getState().setHidden(false);
  }, [pathname, activeName]);
  const hideStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: hideProgress.get() * barTravel }],
  }));

  return (
    <Animated.View
      accessibilityViewIsModal={isMenuOpen}
      onAccessibilityEscape={closeMenu}
      pointerEvents="box-none"
      style={[
        styles.wrap,
        // Clamped: on a device with no home-indicator inset the overlap would otherwise push the
        // bar off the bottom edge. BAR_RESERVED subtracts the same overlap, so content clearance
        // tracks the bar's real position rather than drifting from it.
        {
          paddingBottom: Math.max(
            0,
            insets.bottom + TAB_BAR_BOTTOM_PADDING - BAR_SAFE_AREA_OVERLAP
          ),
        },
        // Only while the menu is open, so the bar doesn't sit under a full-screen box the rest of
        // the time and steal touches from whatever's behind it.
        isMenuOpen && { height: backdropHeight, justifyContent: 'flex-end' },
        hideStyle,
      ]}>
      {isMenuOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss menu"
          // Absolute insets resolve against the padding box, so without cancelling the wrap's
          // horizontal padding the backdrop leaves a live 16pt strip down each edge.
          style={[StyleSheet.absoluteFill, { marginHorizontal: -TAB_BAR_HORIZONTAL_PADDING }]}
          onPress={closeMenu}>
          {/* Dims every dark screen the bar floats over, Code included, so the fan stands out. */}
          {dimmed ? (
            <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, scrimStyle]}>
              <LinearGradient
                colors={MENU_SCRIM_GRADIENT.colors}
                locations={MENU_SCRIM_GRADIENT.locations}
                start={SCRIM_START}
                end={SCRIM_END}
                style={StyleSheet.absoluteFill}
              />
            </Animated.View>
          ) : null}
        </Pressable>
      ) : null}
      {/* Rides above the pill, where the native BottomAccessory used to sit. That container
          supplied the glass itself, which is why LucidAccessory draws no background of its own —
          so GlassMaterial has to supply it here. Its `Host` needs a definite width and a short,
          fixed height or the single line inside it overflows. Hidden while the menu is open, so
          the fan has a clear path above its trigger. */}
      {accessory ? (
        <Animated.View
          pointerEvents={isMenuOpen ? 'none' : 'auto'}
          style={[accessoryStyle, expandedBarStyle]}>
          <GlassMaterial borderRadius={ACCESSORY_HEIGHT / 2} style={styles.accessory}>
            {accessory}
          </GlassMaterial>
        </Animated.View>
      ) : null}
      {isMenuOpen && circleIndex >= 0 ? (
        <MenuPanel
          menuProgress={menuProgress}
          items={overflow}
          activeKey={
            overflowIcon
              ? overflow[findDestination(pathname, activeName, overflow)]?.key
              : undefined
          }
          anchorX={slotCenterXs[circleIndex]}
          bottom={
            Math.max(0, insets.bottom + TAB_BAR_BOTTOM_PADDING - BAR_SAFE_AREA_OVERLAP) +
            PILL_HEIGHT +
            12
          }
          onNavigate={closeMenu}
          onSelectDestination={goToDestination}
        />
      ) : null}
      <View style={[styles.row, expandedBarStyle]} pointerEvents="box-none">
        <TabBarPill
          tabs={tabs}
          circleIndex={circleIndex}
          slotCenterXs={slotCenterXs}
          pillWidth={pillWidth}
          triggerReservedWidth={geometry.triggerReservedWidth}
          activeTab={activeTab}
          overflowIcon={overflowIcon}
          onTabPress={(index) => (index === circleIndex ? toggleMenu() : setActiveTab(index))}
          menuOpen={isMenuOpen}
          menuProgress={menuProgress}
          pillAnimatedStyle={pillAnimatedStyle}
          pillPressed={gestures.pillPressed}
          overflowX={gestures.overflowX}
          overflowY={gestures.overflowY}
          touchX={gestures.touchX}
          touchY={gestures.touchY}
          glowProgress={gestures.glowProgress}
          hoveredTab={gestures.hoveredTab}
          panGesture={gestures.panGesture}
        />

        {/* Shown for stop even with voice off — otherwise the one build that most needs a reachable
            interrupt (no capsule, no composer mic) would have none. Nothing reflows either way:
            the pill's width already reserves the capsule's slot, so an absent capsule
            leaves a gap rather than widening the pill. */}
        {showLucid || stopping ? (
          <LucidCapsule onLucidPress={onLucidPress} stopAction={stopAction} />
        ) : null}
      </View>
    </Animated.View>
  );
}

/** Drag-across-the-pill, deformation and the menu pull. Ported from the reference. */
function usePillGestures(
  setActiveTab: (index: number) => void,
  menuTarget: ReturnType<typeof useSharedValue<number>>,
  toggleMenu: () => void,
  // Both come from the visible-slot geometry rather than a constant, so the drag hit-tests the row
  // that's actually on screen. Turning a slot off re-spaces the others and this has to follow.
  geometry: SlotGeometry
) {
  const { circleIndex, slotCount, starts: slotStarts, pillWidth } = geometry;
  const pillPressed = useSharedValue(0);
  const overflowX = useSharedValue(0);
  const overflowY = useSharedValue(0);
  const touchX = useSharedValue(pillWidth / 2);
  const touchY = useSharedValue(PILL_HEIGHT / 2);
  const glowProgress = useSharedValue(0);
  const hoveredTab = useSharedValue(-1);
  const menuTriggeredByDrag = useSharedValue(false);
  const pendingTab = useSharedValue(-1);

  const applyPendingTab = useCallback(() => {
    const tab = pendingTab.get();
    if (tab >= 0) {
      setActiveTab(tab);
      pendingTab.set(-1);
    }
  }, [setActiveTab, pendingTab]);

  // Walked backwards rather than divided, because the slots are no longer a uniform grid: the
  // circle is narrower than a tab zone and sits in the middle of them, so there's no single
  // zone width to floor-divide by any more.
  const detectAnyTab = useCallback(
    (x: number) => {
      'worklet';
      if (x < TABS_START || x > pillWidth) return -1;
      for (let i = slotCount - 1; i >= 0; i--) {
        if (x >= slotStarts[i]) return i;
      }
      return -1;
    },
    [slotCount, slotStarts, pillWidth]
  );

  const panGesture = useMemo(() => {
    // 0ms long press catches the pressed state before the pan clears its minimum distance. Safe
    // to compose here because the tab slots use gesture-handler Taps rather than Pressables —
    // a LongPress over the pill would swallow Pressable touches.
    const longPress = Gesture.LongPress()
      .minDuration(0)
      .onStart((e) => {
        cancelAnimation(overflowX);
        cancelAnimation(overflowY);
        cancelAnimation(glowProgress);
        touchX.set(e.x);
        touchY.set(e.y);
        pillPressed.set(withTiming(1, { duration: 80 }));
        glowProgress.set(1);
        hoveredTab.set(detectAnyTab(e.x));
      });

    const pan = Gesture.Pan()
      .minDistance(10)
      .onStart((e) => {
        cancelAnimation(overflowX);
        cancelAnimation(overflowY);
        cancelAnimation(glowProgress);
        touchX.set(e.x);
        touchY.set(e.y);
        pillPressed.set(withTiming(1, { duration: 80 }));
        glowProgress.set(1);
      })
      .onUpdate((e) => {
        touchX.set(e.x);
        touchY.set(e.y);

        let ovX = 0;
        if (e.x < 0) ovX = e.x;
        else if (e.x > pillWidth) ovX = e.x - pillWidth;

        let ovY = 0;
        if (e.y < 0) ovY = e.y;
        else if (e.y > PILL_HEIGHT) ovY = e.y - PILL_HEIGHT;

        overflowX.set(ovX);
        overflowY.set(ovY);

        // Latched: once the drag has become a menu pull, dragging back down doesn't silently
        // turn it into a tab switch.
        if (
          circleIndex >= 0 &&
          ovY < MENU_DRAG_THRESHOLD &&
          !menuTriggeredByDrag.get() &&
          menuTarget.get() < 0.5
        ) {
          menuTriggeredByDrag.set(true);
          hoveredTab.set(-1);
          scheduleOnRN(toggleMenu);
          scheduleOnRN(selectionTick);
          overflowX.set(withSpring(0, SPRING_BOUNCY));
          overflowY.set(withSpring(0, SPRING_BOUNCY));
          pillPressed.set(withTiming(0, { duration: 150 }));
          return;
        }

        if (menuTriggeredByDrag.get()) return;

        if (ovX === 0 && ovY === 0) {
          const newTab = detectAnyTab(e.x);
          if (newTab !== hoveredTab.get()) {
            hoveredTab.set(newTab);
            scheduleOnRN(selectionTick);
          }
        } else if (hoveredTab.get() !== -1) {
          hoveredTab.set(-1);
        }
      })
      .onEnd(() => {
        const wasDragMenu = menuTriggeredByDrag.get();
        menuTriggeredByDrag.set(false);

        const commitTab = hoveredTab.get();
        pillPressed.set(withTiming(0, { duration: 150 }));
        glowProgress.set(withTiming(2, { duration: 300 }));
        overflowX.set(withSpring(0, SPRING_BOUNCY));
        overflowY.set(withSpring(0, SPRING_BOUNCY));

        // A menu pull must not also commit the tab underneath its starting point.
        if (wasDragMenu) {
          hoveredTab.set(-1);
          return;
        }

        if (commitTab >= 0 && commitTab !== circleIndex) {
          pendingTab.set(commitTab);
          scheduleOnRN(applyPendingTab);
          scheduleOnRN(selectionTick);
        } else {
          hoveredTab.set(-1);
          if (circleIndex >= 0 && commitTab === circleIndex) {
            scheduleOnRN(toggleMenu);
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
    pillPressed,
    glowProgress,
    hoveredTab,
    menuTriggeredByDrag,
    detectAnyTab,
    menuTarget,
    toggleMenu,
    pendingTab,
    applyPendingTab,
    circleIndex,
    pillWidth,
  ]);

  return {
    pillPressed,
    overflowX,
    overflowY,
    touchX,
    touchY,
    glowProgress,
    hoveredTab,
    panGesture,
  };
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: TAB_BAR_HORIZONTAL_PADDING,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
  accessory: {
    height: ACCESSORY_HEIGHT,
    marginBottom: TAB_BAR_GAP,
  },
  lucid: {
    width: LUCID_BUTTON_SIZE,
    height: LUCID_BUTTON_SIZE,
  },
  lucidInner: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glyph: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
