import { type LucideIcon } from 'lucide-react-native';
import { useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { selectionTick } from './haptics';
import { RAIL_SLOT_HEIGHT, RAIL_WIDTH } from './railGeometry';
import { COLORS, ICON_SIZE, ICON_STROKE_WIDTH, PILL_BORDER_RADIUS } from './theme';

/**
 * One destination in the rail — the vertical counterpart of `TabIcon`.
 *
 * Separate rather than an axis-aware `TabIcon` because the shapes genuinely differ: the bar's slot
 * has a second identity as the chevron trigger, widens into a capsule when it stands in for a
 * menu-only route, and collapses toward the pill's centre as the menu opens. None of that exists
 * here — the rail shows every destination, so there is nothing to overflow and nothing to stand in
 * for — and folding both into one component would mean four props that are always undefined on one
 * side. What the two share is `theme` and `GlowOverlay`, which is the part that has to match.
 *
 * The commit fires from `onFinalize` rather than `onEnd` for the same reason it does on the bar:
 * the rail's own pan runs simultaneously and can win, in which case `onEnd` never arrives and the
 * tap is silently swallowed.
 */
interface RailIconProps {
  index: number;
  icon: LucideIcon;
  label: string;
  isActive: boolean;
  onPress: (index: number) => void;
  /** This slot's centre y — where the glow seeds. A prop rather than a lookup because the rail
   *  re-spaces whenever the destination catalog changes under it. */
  centerY: number;
  railPressed: SharedValue<number>;
  touchX: SharedValue<number>;
  touchY: SharedValue<number>;
  glowProgress: SharedValue<number>;
  hoveredTab: SharedValue<number>;
}

export default function RailIcon({
  index,
  icon: Icon,
  label,
  isActive,
  onPress,
  centerY,
  railPressed,
  touchX,
  touchY,
  glowProgress,
  hoveredTab,
}: RailIconProps) {
  const handlePress = useCallback(() => {
    onPress(index);
  }, [index, onPress]);

  const tap = useMemo(
    () =>
      Gesture.Tap()
        .onBegin(() => {
          // Mirror image of the bar's seeding: there the slot varies in x and the pill's centre
          // fixes y, here the slot varies in y and the rail's centre fixes x.
          touchX.set(RAIL_WIDTH / 2);
          touchY.set(centerY);
          railPressed.set(withTiming(1, { duration: 80 }));
          cancelAnimation(glowProgress);
          glowProgress.set(1);
        })
        .onFinalize(() => {
          railPressed.set(withTiming(0, { duration: 150 }));
          glowProgress.set(withTiming(2, { duration: 300 }));
          hoveredTab.set(-1);
          scheduleOnRN(selectionTick);
          scheduleOnRN(handlePress);
        }),
    [handlePress, centerY, glowProgress, hoveredTab, railPressed, touchX, touchY]
  );

  // The selected slot hides while a drag is hovering another, so there is only ever one
  // highlighted row.
  const activeBgStyle = useAnimatedStyle(() => ({ opacity: hoveredTab.get() === -1 ? 1 : 0 }));
  const hoverBgStyle = useAnimatedStyle(() => ({ opacity: hoveredTab.get() === index ? 1 : 0 }));

  return (
    <GestureDetector gesture={tap}>
      <Animated.View
        accessibilityRole="tab"
        accessibilityLabel={label}
        accessibilityState={{ selected: isActive }}
        style={styles.slot}>
        {isActive ? <Animated.View style={[styles.background, activeBgStyle]} /> : null}
        <Animated.View style={[styles.background, hoverBgStyle]} />
        <View style={styles.iconWrapper}>
          <Icon size={ICON_SIZE} color={COLORS.iconDefault} strokeWidth={ICON_STROKE_WIDTH} />
        </View>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  slot: {
    height: RAIL_SLOT_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: PILL_BORDER_RADIUS,
  },
  background: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: COLORS.surfaceHover,
    borderRadius: PILL_BORDER_RADIUS,
  },
  iconWrapper: {
    width: ICON_SIZE,
    height: ICON_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
