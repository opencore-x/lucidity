import { type LucideIcon } from 'lucide-react-native';
import { useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { selectionTick } from './haptics';
import {
  CIRCLE_SIZE,
  COLORS,
  ICON_SIZE,
  ICON_STROKE_WIDTH,
  PILL_BORDER_RADIUS,
  PILL_HEIGHT,
  PILL_WIDTH,
  SLOT_CENTER_XS,
  TRIGGER_CHEVRON_SIZE,
  TRIGGER_EXPANDED_WIDTH,
} from './constants';

/**
 * One slot in the pill (GH #96). Ported from the reference.
 *
 * `isCircle` marks the overflow slot — a chevron in the reference and here too, ours toggling the
 * menu rather than the reference's own panel. It's a fixed-width circle rather than a flexing
 * zone, and it toggles rather than navigates. `CIRCLE_INDEX` says where it sits, not this file.
 *
 * The commit fires from `onFinalize` rather than `onEnd` deliberately: the pill's own pan gesture
 * runs simultaneously and can win, in which case `onEnd` never arrives and the tap is silently
 * swallowed.
 *
 * `accessibilityRole` and friends live here rather than on a Pressable because the tap is a
 * gesture-handler Tap — the reference has no accessibility at all, and this is the one place the
 * port deliberately adds to it.
 */
interface TabIconProps {
  index: number;
  icon: LucideIcon;
  /** Only the circle slot passes this, and only on a menu-only route: the destination's icon, which
   *  the trigger wears beside its chevron in a widened capsule. See TabBarPill / OVERFLOW_ICONS. */
  overflowIcon?: LucideIcon;
  label: string;
  isActive: boolean;
  onPress: (index: number) => void;
  menuProgress: SharedValue<number>;
  isCircle: boolean;
  pillPressed: SharedValue<number>;
  touchX: SharedValue<number>;
  touchY: SharedValue<number>;
  glowProgress: SharedValue<number>;
  hoveredTab: SharedValue<number>;
}

export default function TabIcon({
  index,
  icon: Icon,
  overflowIcon: OverflowIcon,
  label,
  isActive,
  onPress,
  menuProgress,
  isCircle,
  pillPressed,
  touchX,
  touchY,
  glowProgress,
  hoveredTab,
}: TabIconProps) {
  const circlePressed = useSharedValue(0);
  // The trigger stands in for a menu-only destination: it shows that icon plus a small chevron and
  // widens into a capsule. Every other state (a real tab, or the circle on a real tab) is unchanged.
  const expanded = isCircle && OverflowIcon != null;

  const handlePress = useCallback(() => {
    onPress(index);
  }, [index, onPress]);

  const tap = useMemo(
    () =>
      Gesture.Tap()
        .onBegin(() => {
          touchX.set(SLOT_CENTER_XS[index]);
          touchY.set(PILL_HEIGHT / 2);
          pillPressed.set(withTiming(1, { duration: 80 }));
          cancelAnimation(glowProgress);
          glowProgress.set(1);
          if (isCircle) {
            cancelAnimation(circlePressed);
            circlePressed.set(1);
          }
        })
        .onFinalize(() => {
          pillPressed.set(withTiming(0, { duration: 150 }));
          glowProgress.set(withTiming(2, { duration: 300 }));
          hoveredTab.set(-1);
          if (isCircle) {
            circlePressed.set(withTiming(0, { duration: 200 }));
          }
          scheduleOnRN(selectionTick);
          scheduleOnRN(handlePress);
        }),
    [
      handlePress,
      index,
      isCircle,
      circlePressed,
      glowProgress,
      hoveredTab,
      pillPressed,
      touchX,
      touchY,
    ]
  );

  // While the menu opens, every icon collapses toward the pill's centre and fades out, so the
  // pill reads as morphing into the panel rather than the panel covering it.
  const iconAnimatedStyle = useAnimatedStyle(() => {
    const mp = menuProgress.get();
    if (mp > 0.01) {
      const toCenter = PILL_WIDTH / 2 - SLOT_CENTER_XS[index];
      return {
        opacity: interpolate(mp, [0.15, 0.5], [1, 0], 'clamp'),
        transform: [
          { translateX: interpolate(mp, [0.15, 0.5], [0, toCenter], 'clamp') },
          { scale: interpolate(mp, [0.15, 0.5], [1, 0.3], 'clamp') },
        ],
      };
    }
    return { opacity: 1, transform: [{ translateX: 0 }, { scale: 1 }] };
  });

  // The selected pill hides while a drag is hovering something else, so there's only ever one
  // highlighted slot.
  const activeBgStyle = useAnimatedStyle(() => ({
    opacity: hoveredTab.get() === -1 ? 1 : 0,
  }));

  const hoverBgStyle = useAnimatedStyle(() => {
    const hovered = hoveredTab.get() === index ? 1 : 0;
    return { opacity: isCircle ? Math.max(circlePressed.get(), hovered) : hovered };
  });

  return (
    <GestureDetector gesture={tap}>
      <Animated.View
        accessibilityRole={isCircle ? 'button' : 'tab'}
        accessibilityLabel={label}
        accessibilityState={isCircle ? undefined : { selected: isActive }}
        style={[
          expanded ? styles.triggerExpanded : isCircle ? styles.circleContainer : styles.container,
          iconAnimatedStyle,
        ]}>
        {isActive && (
          <Animated.View
            style={[styles.activeBackground, isCircle && styles.circleBackground, activeBgStyle]}
          />
        )}
        <Animated.View
          style={[styles.activeBackground, isCircle && styles.circleBackground, hoverBgStyle]}
        />
        {expanded && OverflowIcon ? (
          // Destination icon leads, chevron trails as a dimmer, lighter hint that this expands.
          <>
            <OverflowIcon
              size={ICON_SIZE}
              color={COLORS.iconDefault}
              strokeWidth={ICON_STROKE_WIDTH}
            />
            <Icon size={TRIGGER_CHEVRON_SIZE} color={COLORS.textSecondary} strokeWidth={2} />
          </>
        ) : (
          <View style={styles.iconWrapper}>
            <Icon size={ICON_SIZE} color={COLORS.iconDefault} strokeWidth={ICON_STROKE_WIDTH} />
          </View>
        )}
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: PILL_BORDER_RADIUS,
  },
  circleContainer: {
    width: CIRCLE_SIZE,
    height: CIRCLE_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: CIRCLE_SIZE / 2,
  },
  // The circle grown into a capsule to hold a destination icon plus its chevron. Same height as the
  // circle (so the same CIRCLE_SIZE/2 radius reads as a stadium), wider to fit both glyphs.
  triggerExpanded: {
    width: TRIGGER_EXPANDED_WIDTH,
    height: CIRCLE_SIZE,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: CIRCLE_SIZE / 2,
  },
  activeBackground: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: COLORS.surfaceHover,
    borderRadius: PILL_BORDER_RADIUS,
  },
  circleBackground: {
    borderRadius: CIRCLE_SIZE / 2,
  },
  iconWrapper: {
    width: ICON_SIZE,
    height: ICON_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
