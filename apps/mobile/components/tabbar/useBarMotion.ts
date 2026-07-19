import * as React from 'react';
import { Gesture } from 'react-native-gesture-handler';
import {
  useSharedValue,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  withSpring,
  withTiming,
  interpolate,
  Extrapolation,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { selectionTick } from './haptics';
import {
  CIRCLE_SIZE,
  MAX_COMPRESS,
  MAX_PULL,
  MAX_STRETCH,
  MENU_DRAG_THRESHOLD,
  PAN_MIN_DISTANCE,
  PILL_HEIGHT,
  PRESS_SCALE,
  SPRING,
  SPRING_BOUNCY,
  dampedOverflow,
  pillWidth,
  tabCenterXs,
  zoneAtX,
} from './geometry';

/**
 * Gesture + animation layer for the pill (GH #96).
 *
 * The behaviour worth naming, because it's the reason the bar is hand-rolled and not just
 * restyled: you can press the pill and *drag along it*, and the indicator tracks your finger
 * across tab zones, committing only on release. Drag up past a threshold instead and the pill
 * hands off to the overflow menu. Neither is expressible through a `UITabBar`.
 *
 * The deformation is rubber-banding, not a scale animation — overflow past the pill's edge is
 * damped asymptotically (see `dampedOverflow`) so the shape stretches along the drag axis and
 * compresses on the perpendicular one, bounded by MAX_STRETCH/MAX_COMPRESS. That asymmetry is
 * what reads as "liquid" rather than "zoomed".
 *
 * Long-press with a 0ms threshold composed simultaneously with the pan is how the pressed state
 * registers the instant you touch down — a pan alone doesn't fire until it has travelled
 * PAN_MIN_DISTANCE, so the pill would sit inert for the first few pixels of every drag.
 */
export function useBarMotion({
  width,
  tabCount,
  activeIndex,
  onCommit,
  onOpenMenu,
}: {
  width: number;
  tabCount: number;
  activeIndex: number;
  onCommit: (index: number) => void;
  onOpenMenu: () => void;
}) {
  const centers = React.useMemo(() => tabCenterXs(width, tabCount), [width, tabCount]);
  const pill = pillWidth(width);

  // Reduce Motion turns off the squashing and the ripple but keeps the indicator tracking your
  // finger — that one is feedback about what you're selecting, not decoration, and removing it
  // would leave a drag with nothing to show for it.
  const reducedMotion = useReducedMotion();

  const pressed = useSharedValue(0);
  const overflowX = useSharedValue(0);
  const overflowY = useSharedValue(0);
  const hovered = useSharedValue(activeIndex);
  // Starts *finished* (1 → fully faded). At 0 the ripple is at full opacity, so initialising
  // there would park a permanent accent blob at the pill's left edge before anything is tapped.
  const glow = useSharedValue(1);
  const glowX = useSharedValue(0);
  const draggingToMenu = useSharedValue(false);

  // Follows the hovered zone while dragging and the committed tab otherwise, so releasing doesn't
  // snap backwards before the navigation lands.
  const indicatorX = useDerivedValue(() => {
    const index = hovered.get();
    const target = centers[index] ?? centers[activeIndex] ?? 0;
    return withSpring(target, SPRING);
  }, [centers, activeIndex]);

  React.useEffect(() => {
    hovered.set(activeIndex);
  }, [activeIndex, hovered]);

  const gesture = React.useMemo(() => {
    // A single Pan, deliberately. The reference composes a 0ms LongPress alongside it to catch
    // the pressed state before the pan travels its minimum distance, but a LongPress over the
    // whole pill swallows taps from the `Pressable` tab buttons underneath — and those are what
    // VoiceOver activates. `onBegin` already fires on touch-down, so the only thing given up is
    // a few pixels of press feedback at the very start of a drag, which is a good trade for
    // keeping the tabs operable by assistive tech.
    return Gesture.Pan()
      .minDistance(PAN_MIN_DISTANCE)
      .onBegin((e) => {
        pressed.set(withSpring(1, SPRING_BOUNCY));
        const zone = zoneAtX(e.x, width, tabCount);
        if (zone >= 0) hovered.set(zone);
        glowX.set(e.x);
      })
      .onUpdate((e) => {
        // Past the top edge the gesture stops being about tabs and becomes a menu pull. Latched,
        // so dragging back down doesn't silently turn it into a tab switch mid-drag.
        if (e.translationY < MENU_DRAG_THRESHOLD && !draggingToMenu.get()) {
          draggingToMenu.set(true);
          scheduleOnRN(onOpenMenu);
        }
        if (draggingToMenu.get()) return;

        const zone = zoneAtX(e.x, width, tabCount);
        if (zone >= 0 && zone !== hovered.get()) {
          hovered.set(zone);
          scheduleOnRN(selectionTick);
        }

        // Only travel *outside* the pill deforms it; inside, the finger just picks a zone.
        const beyondX = e.x < 0 ? e.x : e.x > pill ? e.x - pill : 0;
        const beyondY = e.y < 0 ? e.y : e.y > PILL_HEIGHT ? e.y - PILL_HEIGHT : 0;
        overflowX.set(dampedOverflow(beyondX));
        overflowY.set(dampedOverflow(beyondY));
      })
      .onEnd((e) => {
        if (draggingToMenu.get()) return;
        const zone = zoneAtX(e.x, width, tabCount);
        if (zone >= 0) {
          glowX.set(e.x);
          glow.set(0);
          glow.set(withTiming(1, { duration: 300 }));
          scheduleOnRN(onCommit, zone);
        }
      })
      .onFinalize(() => {
        pressed.set(withSpring(0, SPRING_BOUNCY));
        overflowX.set(withSpring(0, SPRING));
        overflowY.set(withSpring(0, SPRING));
        draggingToMenu.set(false);
      });
  }, [
    width,
    tabCount,
    pill,
    onCommit,
    onOpenMenu,
    pressed,
    overflowX,
    overflowY,
    hovered,
    glow,
    glowX,
    draggingToMenu,
  ]);

  const pillStyle = useAnimatedStyle(() => {
    if (reducedMotion) return {};
    const dx = Math.abs(overflowX.get());
    const dy = Math.abs(overflowY.get());
    const stretchX = interpolate(dx, [0, MAX_PULL], [0, MAX_STRETCH], Extrapolation.CLAMP);
    const stretchY = interpolate(dy, [0, MAX_PULL], [0, MAX_STRETCH], Extrapolation.CLAMP);
    // Stretching one axis pinches the other — that trade is the whole illusion.
    const compressX = interpolate(dy, [0, MAX_PULL], [0, MAX_COMPRESS], Extrapolation.CLAMP);
    const compressY = interpolate(dx, [0, MAX_PULL], [0, MAX_COMPRESS], Extrapolation.CLAMP);
    const base = interpolate(pressed.get(), [0, 1], [1, PRESS_SCALE]);
    return {
      transform: [
        { translateX: overflowX.get() * 0.3 },
        { translateY: overflowY.get() * 0.3 },
        { scaleX: base * (1 + stretchX) * (1 - compressX) },
        { scaleY: base * (1 + stretchY) * (1 - compressY) },
      ],
    };
  });

  const indicatorStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: indicatorX.get() - CIRCLE_SIZE / 2 }],
  }));

  const glowStyle = useAnimatedStyle(() => ({
    opacity: reducedMotion ? 0 : interpolate(glow.get(), [0, 1], [0.2, 0], Extrapolation.CLAMP),
    transform: [
      { translateX: glowX.get() - CIRCLE_SIZE / 2 },
      { scale: interpolate(glow.get(), [0, 1], [1, 4], Extrapolation.CLAMP) },
    ],
  }));

  return { gesture, pillStyle, indicatorStyle, glowStyle };
}
