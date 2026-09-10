import { StyleSheet, View } from 'react-native';
import {
  GestureDetector,
  type ComposedGesture,
  type GestureType,
} from 'react-native-gesture-handler';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useDerivedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { type LucideIcon } from 'lucide-react-native';

import GlassMaterial from './GlassMaterial';
import { GlowOverlay } from './GlowOverlay';
import RailIcon from './RailIcon';
import {
  RAIL_BORDER_RADIUS,
  RAIL_EXPANDED_RADIUS,
  RAIL_EXPANDED_WIDTH,
  RAIL_WIDTH,
} from './railGeometry';
import { liquidGlassTransform } from './theme';

const GLOW_SIZE = 200;

/**
 * The rail's glass capsule — the vertical counterpart of `TabBarPill`.
 *
 * Same material, same glow, same deformation. `liquidGlassTransform` needed nothing changing to
 * work here: it already takes the two overflow axes and the two half-extents separately, and
 * stretches along whichever axis the drag is on while pinching the other, so handing it the rail's
 * half-width and half-height gives the vertical behaviour for free.
 */
export type RailTab = { icon: LucideIcon; label: string };

interface SidebarRailProps {
  tabs: RailTab[];
  activeTab: number;
  /** The slot that toggles the expansion rather than navigating. */
  triggerIndex: number;
  onTabPress: (index: number) => void;
  /** Centre y of each slot — where a tap seeds its glow. */
  slotCenterYs: readonly number[];
  /** The capsule's live height, halved for the deformation's y axis. */
  railHeight: number;
  /** 0 collapsed, 1 expanded. */
  expandProgress: SharedValue<number>;
  panGesture: ComposedGesture | GestureType;
  railPressed: SharedValue<number>;
  overflowX: SharedValue<number>;
  overflowY: SharedValue<number>;
  touchX: SharedValue<number>;
  touchY: SharedValue<number>;
  glowProgress: SharedValue<number>;
  hoveredTab: SharedValue<number>;
}

export default function SidebarRail({
  tabs,
  activeTab,
  triggerIndex,
  onTabPress,
  slotCenterYs,
  railHeight,
  expandProgress,
  panGesture,
  railPressed,
  overflowX,
  overflowY,
  touchX,
  touchY,
  glowProgress,
  hoveredTab,
}: SidebarRailProps) {
  const halfH = railHeight / 2;
  const railGlassStyle = useAnimatedStyle(() => {
    // Deformation is suppressed once the rail is open, the same way the pill stops deforming once
    // it has become a panel: a 220pt sheet that squashes when you brush it reads as broken rather
    // than playful.
    if (expandProgress.get() > 0.5) {
      return { transform: [{ translateX: 0 }, { translateY: 0 }, { scaleX: 1 }, { scaleY: 1 }] };
    }
    return liquidGlassTransform(
      railPressed.get(),
      overflowX.get(),
      overflowY.get(),
      RAIL_WIDTH / 2,
      halfH
    );
  });

  // Width and radius travel together, so the glass reads as one shape widening rather than a
  // capsule being swapped for a panel.
  const railSizeStyle = useAnimatedStyle(() => ({
    width: interpolate(expandProgress.get(), [0, 1], [RAIL_WIDTH, RAIL_EXPANDED_WIDTH]),
  }));
  const animatedRadius = useDerivedValue(() =>
    interpolate(expandProgress.get(), [0, 1], [RAIL_BORDER_RADIUS, RAIL_EXPANDED_RADIUS])
  );

  return (
    <GestureDetector gesture={panGesture}>
      <Animated.View style={railGlassStyle}>
        <Animated.View style={[styles.rail, { height: railHeight }, railSizeStyle]}>
          <GlassMaterial borderRadius={animatedRadius} style={styles.glassMaterial}>
            <View style={styles.iconsColumn} accessibilityRole="tablist">
              {tabs.map((tab, index) => (
                <RailIcon
                  key={tab.label}
                  index={index}
                  icon={tab.icon}
                  label={tab.label}
                  isActive={activeTab === index}
                  isTrigger={index === triggerIndex}
                  onPress={onTabPress}
                  centerY={slotCenterYs[index] ?? 0}
                  expandProgress={expandProgress}
                  railPressed={railPressed}
                  touchX={touchX}
                  touchY={touchY}
                  glowProgress={glowProgress}
                  hoveredTab={hoveredTab}
                />
              ))}
            </View>
          </GlassMaterial>
          <GlowOverlay
            size={GLOW_SIZE}
            id="railGlow"
            touchX={touchX}
            touchY={touchY}
            glowProgress={glowProgress}
          />
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  // Width and radius are animated, so neither is set here. `overflow: hidden` is load-bearing:
  // each row is laid out at the expanded width whatever the rail is doing, and this is what clips
  // the labels while it is narrow.
  rail: {
    overflow: 'hidden',
  },
  glassMaterial: {
    flex: 1,
    alignSelf: 'stretch',
  },
  iconsColumn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
  },
});
