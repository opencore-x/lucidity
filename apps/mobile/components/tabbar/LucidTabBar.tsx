import * as React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BackHandler, Pressable, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { ChevronsUpDown, Square, type LucideIcon } from 'lucide-react-native';
import { usePathname, useRouter } from 'expo-router';
import { useTabSlots, type TabDestination } from '@/hooks/useTabSlots';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { useTabBarStore } from '@/stores/tabBarStore';
import GlassMaterial from './GlassMaterial';
import { GlowOverlay } from './GlowOverlay';
import TabBarPill, { type PillTab } from './TabBarPill';
import { LucidMark } from './LucidMark';
import { selectionTick } from './haptics';
import {
  COLORS,
  ICON_SIZE,
  ICON_STROKE_WIDTH,
  LUCID_BUTTON_SIZE,
  MENU_BORDER_RADIUS,
  PILL_BORDER_RADIUS,
  PILL_HEIGHT,
  SPRING_BOUNCY,
  SPRING_MENU_CLOSE,
  SPRING_MENU_OPEN,
  TAB_BAR_GAP,
  TAB_BAR_HORIZONTAL_PADDING,
  ACCESSORY_HEIGHT,
  liquidGlassTransform,
} from './theme';
import {
  MENU_DRAG_THRESHOLD,
  menuHeight,
  useBarMetrics,
  TAB_BAR_BOTTOM_PADDING,
  TABS_START,
  type SlotGeometry,
  BAR_SAFE_AREA_OVERLAP,
} from './barGeometry';

/**
 * The custom tab bar (GH #96), ported from SchroederNathan/linear-tab-bar.
 *
 * The reference drives everything from its own `useState(0)`; ours is the one part that had to be
 * rewritten, because the source of truth is expo-router's navigation state. Everything else —
 * material, gestures, deformation, menu morph — is kept as close to the original as it goes.
 *
 * Slot mapping: Dash, Code, Chat, Search, then a trailing chevron circle that toggles the menu
 * instead of navigating, then Lucid detached in the reference's search-button position. Lucid is
 * detached precisely because it is *not* a route — it fires the voice overlay on whatever screen
 * you're already reading, which is exactly what a native tab could never do (the navigator emits
 * `tabPress` without `canPreventDefault` and dispatches `JUMP_TO` regardless).
 *
 * NOT ported: the reference's SearchBar — its morphing text input needs
 * `react-native-keyboard-controller`, and our Search is a destination rather than an input.
 */

/**
 * The chevron circle. Not a route — toggles the menu. A double chevron rather than `⋯` (which said
 * "more of something" without saying where from, leaving the drag-up gesture with no affordance)
 * and rather than a single one, which had to be animated to stop lying about the direction. The
 * pair states both at rest: up expands, down collapses. Same glyph Linear uses for this.
 *
 * The destination slots ahead of it come from `useTabSlots`, so the bar is whatever the person left
 * switched on rather than a fixed five.
 */
const CIRCLE_TAB: PillTab = { icon: ChevronsUpDown, label: 'More' };

/**
 * Which slot the bar should light, given where you're standing.
 *
 * Order matters and is the whole subtlety. A path is more specific than a route name — `/today`
 * lives inside the `(dashboard)` stack, so standing on it leaves `(dashboard)` focused, and a
 * name-first check would light Dash while you were plainly somewhere else. So: paths first, names
 * only as the fallback for the four destinations that share the bare `/`.
 *
 * The circle is the answer whenever the destination you're on isn't on the bar — it wears that
 * destination's icon and takes the highlight, so the bar always says where you are rather than
 * lighting nothing (or, worse, lighting the tab you drilled out of).
 */
function resolveActiveSlot(
  pathname: string,
  activeName: string | undefined,
  onBar: readonly TabDestination[],
  offBar: readonly TabDestination[],
  circleIndex: number
): { activeTab: number; overflowIcon?: LucideIcon } {
  const byPath = onBar.findIndex((d) => d.href === pathname);
  if (byPath >= 0) return { activeTab: byPath };

  const offBarByPath = offBar.find((d) => d.href === pathname);
  if (offBarByPath) return { activeTab: circleIndex, overflowIcon: offBarByPath.icon };

  // Only reached for the destinations whose path is bare `/`, where the route name is the one
  // handle there is. Guarded on `!d.href` so a named-screen group (Chat, Projects) can't win here
  // on a path that already failed to match it above.
  if (activeName) {
    const byName = onBar.findIndex((d) => d.route === activeName && !d.href);
    if (byName >= 0) return { activeTab: byName };

    const offBarByName = offBar.find((d) => d.route === activeName);
    if (offBarByName) return { activeTab: circleIndex, overflowIcon: offBarByName.icon };
  }

  return { activeTab: circleIndex };
}

const LUCID_HALF = LUCID_BUTTON_SIZE / 2;
const GLOW_SIZE = 120;
/** A shade under a tab glyph: it's a solid fill rather than a stroke, so matching ICON_SIZE would
 *  read heavier than everything around it. */
const STOP_GLYPH_SIZE = ICON_SIZE - 4;

export function LucidTabBar({
  state,
  navigation,
  insets,
  showLucid,
  onLucidPress,
  stopAction,
  accessory,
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
}) {
  const menuProgress = useSharedValue(0);
  // Where the menu is *heading* (0 closed, 1 open), as opposed to where the spring currently is.
  // Every open/closed decision reads this; `menuProgress` is for drawing only.
  const menuTarget = useSharedValue(0);
  // Drives the dismiss backdrop, so it has to be React state rather than only a shared value.
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  // Full focused path (`/notes`), not just the top-level tab name — the menu-only destinations are
  // pushed inside the dashboard stack, so the tab name alone can't tell them apart from Dash.
  const pathname = usePathname();
  const router = useRouter();

  // Which slots are on the bar, and the geometry that follows from how many there are. Everything
  // downstream — glow seeding, drag hit-testing, the icons' collapse — reads this rather than a
  // module constant, because the bar is whatever arrangement the person chose.
  const { destinations, geometry, overflow } = useTabSlots();
  const { circleIndex, centerXs: slotCenterXs, pillWidth } = geometry;
  // Only the backdrop's height is needed here; the pill's width arrives already baked into the
  // geometry above, so there is one live-width path rather than two that can disagree.
  const { backdropHeight } = useBarMetrics();
  const tabs = React.useMemo<PillTab[]>(
    () => [...destinations.map((d) => ({ icon: d.icon, label: d.label })), CIRCLE_TAB],
    [destinations]
  );

  // The panel is as tall as its list, and the list is exactly what isn't on the bar.
  const expandedHeight = menuHeight(overflow.length);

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

  // One entry point for every way you can reach a destination — a slot tap, a drag committed on the
  // pill, or a menu row — so the two kinds stay one concept at every call site.
  //
  // A tab group is switched by route NAME, because its segment is stripped from the URL:
  // `(code)/index.tsx` and `(search)/index.tsx` are both `/`, so there is no path that means "the
  // Code tab". Anything else has a real path and is navigated to.
  const goToDestination = useCallback(
    (d: TabDestination) => {
      // Unconditional and first: a destination committed by the pill's pan (rather than a slot tap)
      // used to leave `isMenuOpen` true, so the screen-tall dismiss backdrop stayed mounted over
      // the screen it had just navigated to and ate every touch — the app looked frozen but
      // rendered fine. Every early return below is a path that would have stranded it.
      closeMenu();

      const route = d.route ? state.routes.find((r) => r.name === d.route) : undefined;
      if (!route) {
        // `navigate` rather than `push`: hopping Today → Notes → Today would otherwise stack three
        // deep, so back needed as many presses as you'd made hops — which reads as a dead button.
        if (!d.href || pathname === d.href) return;
        router.navigate(d.href as Parameters<typeof router.navigate>[0]);
        return;
      }

      const event = navigation.emit({
        type: 'tabPress',
        target: route.key,
        canPreventDefault: true,
      });
      if (event.defaultPrevented) return;

      if (state.routes[state.index]?.key === route.key) {
        // Already the focused tab, where `navigate` is a no-op. Today/Milestones/Notes are pushed
        // *inside* the dashboard stack, so parking on one leaves `(dashboard)` focused and tapping
        // Dash did nothing at all, forever — the "it never navigates back to Dashboard" report.
        // Popping the nested stack is what a stock tab bar does with a press on the active tab.
        //
        // The action is written out rather than built with `StackActions.popToTop()` because
        // expo-router re-exports `StackRouter` but not `StackActions`. `target` pins it to this
        // tab's own stack, so an untargeted dispatch can't bubble up and pop the root instead.
        const nestedKey = route.state?.key;
        if (nestedKey && (route.state?.index ?? 0) > 0) {
          navigation.dispatch({ type: 'POP_TO_TOP', target: nestedKey });
        }
        return;
      }
      navigation.navigate(route.name);
    },
    [navigation, state.routes, state.index, closeMenu, router, pathname]
  );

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

  // Width/height/radius morph from pill to panel. Separate from the deformation, which rides on
  // an outer view inside TabBarPill.
  const pillAnimatedStyle = useAnimatedStyle(() => {
    const mp = menuProgress.get();
    if (mp > 0.01) {
      return {
        width: pillWidth,
        height: interpolate(mp, [0, 0.1, 1], [PILL_HEIGHT, PILL_HEIGHT, expandedHeight]),
        marginRight: TAB_BAR_GAP,
        borderRadius: interpolate(mp, [0, 0.8], [PILL_BORDER_RADIUS, MENU_BORDER_RADIUS], 'clamp'),
        // Do not retune piecemeal — the four points are what make it read as a squeeze.
        transform: [{ scaleX: interpolate(mp, [0, 0.15, 0.5, 0.85], [1, 0.7, 0.85, 1], 'clamp') }],
      };
    }
    return {
      width: pillWidth,
      height: PILL_HEIGHT,
      marginRight: TAB_BAR_GAP,
      borderRadius: PILL_BORDER_RADIUS,
      transform: [{ scaleX: 1 }],
    };
  });

  const gestures = usePillGestures(setActiveTab, menuTarget, toggleMenu, geometry);

  // The capsule wears two jobs. Read the current one through a ref so the identity handed to the
  // gesture hook never changes: it memoizes on that callback, and rebuilding the gesture mid-turn
  // would drop a touch already in flight (the very touch that's trying to stop the reply).
  const stopping = stopAction != null;
  const stopRef = useRef(stopAction);
  useEffect(() => {
    stopRef.current = stopAction;
  }, [stopAction]);
  const onCapsulePress = useCallback(() => {
    const stop = stopRef.current;
    if (stop) stop();
    else onLucidPress();
  }, [onLucidPress]);
  const lucid = useLucidButtonGestures(onCapsulePress);

  // Cross-fade rather than swap: the glyph changes under a thumb that may already be resting there,
  // and an instant flip reads as the Lucid button having done something strange. Slow enough to
  // register as a state change, quick enough not to feel like a transition you're waiting on.
  const stopProgress = useSharedValue(0);
  useEffect(() => {
    stopProgress.set(withTiming(stopping ? 1 : 0, { duration: 200 }));
  }, [stopping, stopProgress]);
  const markStyle = useAnimatedStyle(() => ({ opacity: 1 - stopProgress.get() }));
  const stopStyle = useAnimatedStyle(() => ({ opacity: stopProgress.get() }));

  // The pill's 0ms long-press latches a hovered slot the instant you touch down — including a
  // touch that lands on a menu row (the row's own tap is cancelled by that long-press, so it never
  // clears anything; see MenuPanel). Left stale, `activeBgStyle` reads it and suppresses the
  // active-slot highlight. Clear it whenever the menu settles closed, so the destination you just
  // picked — the circle for a menu-only route, or any tab — actually lights up.
  useEffect(() => {
    if (!isMenuOpen) gestures.hoveredTab.set(-1);
  }, [isMenuOpen, gestures.hoveredTab]);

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
  // Overridden while the capsule is holding stop: the bar minimizes on scroll, and scrolling back
  // through the transcript is exactly what you do while a reply streams — which would slide the
  // interrupt off-screen at the one moment it's the control you want. Pinned, not exempted from
  // the store, so the scroll surface needs to know nothing about this.
  const hidden = useTabBarStore((s) => s.hidden) && !stopping;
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
  }, [pathname]);
  const hideStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: hideProgress.get() * barTravel }],
  }));

  return (
    <Animated.View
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
          onPress={closeMenu}
        />
      ) : null}
      {/* Rides above the pill, where the native BottomAccessory used to sit. That container
          supplied the glass itself, which is why LucidAccessory draws no background of its own —
          so GlassMaterial has to supply it here. Its `Host` needs a definite width and a short,
          fixed height or the single line inside it overflows. Hidden while the menu is open, so
          the 420pt panel doesn't grow up through it. */}
      {accessory ? (
        <Animated.View style={accessoryStyle}>
          <GlassMaterial borderRadius={ACCESSORY_HEIGHT / 2} style={styles.accessory}>
            {accessory}
          </GlassMaterial>
        </Animated.View>
      ) : null}
      <View style={styles.row} pointerEvents="box-none">
        <TabBarPill
          tabs={tabs}
          circleIndex={circleIndex}
          slotCenterXs={slotCenterXs}
          pillWidth={pillWidth}
          onSelectDestination={goToDestination}
          triggerReservedWidth={geometry.triggerReservedWidth}
          activeTab={activeTab}
          overflowIcon={overflowIcon}
          onTabPress={(index) => (index === circleIndex ? toggleMenu() : setActiveTab(index))}
          onMenuNavigate={closeMenu}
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
          <GestureDetector gesture={lucid.gesture}>
            <Animated.View
              accessibilityRole="button"
              accessibilityLabel={stopping ? 'Stop reply' : 'Ask Lucid'}
              style={lucid.style}>
              <GlassMaterial borderRadius={LUCID_HALF} style={styles.lucid}>
                <View style={styles.lucidInner}>
                  {/* Stacked and cross-faded rather than branched, so neither glyph shifts as the
                      other arrives — both are centred in the same box. */}
                  <Animated.View style={[styles.glyph, markStyle]} pointerEvents="none">
                    <LucidMark
                      size={ICON_SIZE}
                      color={COLORS.iconDefault}
                      strokeWidth={ICON_STROKE_WIDTH}
                    />
                  </Animated.View>
                  {/* Both layers are inert: the capsule is a single target owned by the
                      GestureDetector above, and an opacity-0 layer still occupies its box. */}
                  <Animated.View style={[styles.glyph, stopStyle]} pointerEvents="none">
                    <Square size={STOP_GLYPH_SIZE} color={COLORS.stopRed} fill={COLORS.stopRed} />
                  </Animated.View>
                </View>
              </GlassMaterial>
              <GlowOverlay
                size={GLOW_SIZE}
                id="lucidGlow"
                touchX={lucid.touchX}
                touchY={lucid.touchY}
                glowProgress={lucid.glowProgress}
              />
            </Animated.View>
          </GestureDetector>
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
        if (ovY < MENU_DRAG_THRESHOLD && !menuTriggeredByDrag.get() && menuTarget.get() < 0.5) {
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

        // While the panel is open the pill's slots are behind it and unreachable, but this pan
        // still spans the whole panel: a touch in its top PILL_HEIGHT band (the "Menu" header)
        // keeps a slot latched, so a small drag there navigated to a tab nobody aimed at. The
        // panel's own rows and the backdrop own every gesture once it's open.
        if (wasDragMenu || menuTarget.get() > 0.5) {
          hoveredTab.set(-1);
          return;
        }

        if (commitTab >= 0 && commitTab !== circleIndex) {
          pendingTab.set(commitTab);
          scheduleOnRN(applyPendingTab);
          scheduleOnRN(selectionTick);
        } else {
          hoveredTab.set(-1);
          if (commitTab === circleIndex) {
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

/** Lucid's detached capsule — same press/deform treatment as the reference's search button. */
function useLucidButtonGestures(onPress: () => void) {
  const pressed = useSharedValue(0);
  const overflowX = useSharedValue(0);
  const overflowY = useSharedValue(0);
  const touchX = useSharedValue(LUCID_HALF);
  const touchY = useSharedValue(PILL_HEIGHT / 2);
  const glowProgress = useSharedValue(0);

  const gesture = useMemo(() => {
    const tap = Gesture.Tap()
      .onBegin(() => {
        touchX.set(LUCID_HALF);
        touchY.set(PILL_HEIGHT / 2);
        pressed.set(withTiming(1, { duration: 80 }));
        cancelAnimation(glowProgress);
        glowProgress.set(1);
      })
      .onFinalize(() => {
        pressed.set(withTiming(0, { duration: 150 }));
        glowProgress.set(withTiming(2, { duration: 300 }));
        scheduleOnRN(selectionTick);
        scheduleOnRN(onPress);
      });

    const pan = Gesture.Pan()
      .minDistance(10)
      .onUpdate((e) => {
        touchX.set(e.x);
        touchY.set(e.y);
        let ovX = 0;
        if (e.x < 0) ovX = e.x;
        else if (e.x > LUCID_BUTTON_SIZE) ovX = e.x - LUCID_BUTTON_SIZE;
        let ovY = 0;
        if (e.y < 0) ovY = e.y;
        else if (e.y > PILL_HEIGHT) ovY = e.y - PILL_HEIGHT;
        overflowX.set(ovX);
        overflowY.set(ovY);
      })
      .onEnd(() => {
        overflowX.set(withSpring(0, SPRING_BOUNCY));
        overflowY.set(withSpring(0, SPRING_BOUNCY));
      });

    return Gesture.Simultaneous(tap, pan);
  }, [pressed, overflowX, overflowY, touchX, touchY, glowProgress, onPress]);

  const style = useAnimatedStyle(() =>
    liquidGlassTransform(
      pressed.get(),
      overflowX.get(),
      overflowY.get(),
      LUCID_HALF,
      PILL_HEIGHT / 2
    )
  );

  return { gesture, style, touchX, touchY, glowProgress };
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
