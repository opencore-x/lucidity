import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { type LucideIcon } from 'lucide-react-native';

import GlassMaterial from './GlassMaterial';
import { GlowOverlay } from './GlowOverlay';
import RailIcon from './RailIcon';
import { RAIL_BORDER_RADIUS, RAIL_WIDTH } from './railGeometry';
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
  onTabPress: (index: number) => void;
  /** Centre y of each slot — where a tap seeds its glow. */
  slotCenterYs: readonly number[];
  /** The capsule's live height, halved for the deformation's y axis. */
  railHeight: number;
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
  onTabPress,
  slotCenterYs,
  railHeight,
  railPressed,
  overflowX,
  overflowY,
  touchX,
  touchY,
  glowProgress,
  hoveredTab,
}: SidebarRailProps) {
  const halfH = railHeight / 2;
  const railGlassStyle = useAnimatedStyle(() =>
    liquidGlassTransform(railPressed.get(), overflowX.get(), overflowY.get(), RAIL_WIDTH / 2, halfH)
  );

  return (
    <Animated.View style={railGlassStyle}>
      <View style={[styles.rail, { height: railHeight }]}>
        <GlassMaterial borderRadius={RAIL_BORDER_RADIUS} style={styles.glassMaterial}>
          <View style={styles.iconsColumn} accessibilityRole="tablist">
            {tabs.map((tab, index) => (
              <RailIcon
                key={tab.label}
                index={index}
                icon={tab.icon}
                label={tab.label}
                isActive={activeTab === index}
                onPress={onTabPress}
                centerY={slotCenterYs[index] ?? 0}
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
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  rail: {
    width: RAIL_WIDTH,
    borderRadius: RAIL_BORDER_RADIUS,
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
