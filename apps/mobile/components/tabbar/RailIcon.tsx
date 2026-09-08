import { type LucideIcon } from 'lucide-react-native';
import { useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { selectionTick } from './haptics';
import { RAIL_EXPANDED_WIDTH, RAIL_SLOT_HEIGHT, RAIL_WIDTH } from './railGeometry';
import { COLORS, ICON_SIZE, ICON_STROKE_WIDTH, PILL_BORDER_RADIUS } from './theme';

/**
 * One row in the rail — the vertical counterpart of `TabIcon`.
 *
 * Separate rather than an axis-aware `TabIcon` because the shapes genuinely differ: the bar's slot
 * collapses toward the pill's centre as the menu opens, and its trigger widens into a capsule to
 * stand in for a menu-only route. Neither exists here — the rail shows every destination, so there
 * is nothing to overflow and nothing to stand in for — and folding both into one component would
 * mean props that are always undefined on one side. What the two share is `theme` and
 * `GlowOverlay`, which is the part that has to match.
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
  /** The trigger slot toggles the expansion instead of navigating, so it takes no selected state
   *  and its icon is a chevron rather than a destination's. */
  isTrigger: boolean;
  onPress: (index: number) => void;
  /** This slot's centre y — where the glow seeds. A prop rather than a lookup because the rail
   *  re-spaces whenever the destination catalog changes under it. */
  centerY: number;
  /** 0 collapsed, 1 expanded. Drives the label alone; the rail's width is the parent's job. */
  expandProgress: SharedValue<number>;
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
  isTrigger,
  onPress,
  centerY,
  expandProgress,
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
          // fixes y, here the slot varies in y and the collapsed rail's centre fixes x. Fixed at
          // the COLLAPSED centre on purpose — the glow should bloom from under the icon, which
          // does not move when the rail expands.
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

  // Trails the width rather than tracking it: at 0.35 the rail is already wide enough to hold a
  // word, and fading in alongside the spring makes the text look like it is being stretched into
  // place. Out faster than in, so a collapse never leaves text painted over the narrowing glass.
  const labelStyle = useAnimatedStyle(() => ({
    opacity: interpolate(expandProgress.get(), [0.35, 0.8], [0, 1], 'clamp'),
  }));

  return (
    <GestureDetector gesture={tap}>
      <Animated.View
        accessibilityRole={isTrigger ? 'button' : 'tab'}
        accessibilityLabel={label}
        accessibilityState={isTrigger ? undefined : { selected: isActive }}
        style={styles.slot}>
        {isActive ? <Animated.View style={[styles.background, activeBgStyle]} /> : null}
        <Animated.View style={[styles.background, hoverBgStyle]} />
        {/* Laid out at the expanded width whatever the rail is doing, and clipped by the capsule
            while it is narrow. Re-flowing the text on every frame of the morph would cost more
            than it saves, and the icon has to stay put across the whole animation — which it does
            because this row is leading-aligned at the collapsed centre rather than centred. */}
        <View style={styles.row} pointerEvents="none">
          <View style={styles.iconWrapper}>
            <Icon size={ICON_SIZE} color={COLORS.iconDefault} strokeWidth={ICON_STROKE_WIDTH} />
          </View>
          <Animated.Text style={[styles.label, labelStyle]} numberOfLines={1}>
            {label}
          </Animated.Text>
        </View>
      </Animated.View>
    </GestureDetector>
  );
}

/** Puts the icon's centre exactly on the collapsed rail's centre line, so expanding the rail
 *  slides the label out from behind an icon that does not move. */
const ROW_LEADING = (RAIL_WIDTH - ICON_SIZE) / 2;

const styles = StyleSheet.create({
  slot: {
    // Follows the capsule rather than being fixed, so the touch target is exactly the glass you
    // can see. A fixed expanded width would leave an invisible target out over the screen while
    // the rail was collapsed.
    width: '100%',
    height: RAIL_SLOT_HEIGHT,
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
  row: {
    width: RAIL_EXPANDED_WIDTH,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: ROW_LEADING,
    gap: 14,
  },
  iconWrapper: {
    width: ICON_SIZE,
    height: ICON_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    color: COLORS.textPrimary,
    fontSize: 15,
    fontWeight: '500',
  },
});
