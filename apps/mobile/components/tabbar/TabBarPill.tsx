import { StyleSheet, View, type ViewStyle } from 'react-native';
import {
  GestureDetector,
  type GestureType,
  type ComposedGesture,
} from 'react-native-gesture-handler';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useDerivedValue,
  type AnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';
import { type LucideIcon } from 'lucide-react-native';
import { type TabDestination } from '@/hooks/useTabSlots';
import {
  ICON_PADDING,
  MENU_BORDER_RADIUS,
  PILL_BORDER_RADIUS,
  PILL_HEIGHT,
  liquidGlassTransform,
} from './theme';
import GlassMaterial from './GlassMaterial';
import { GlowOverlay } from './GlowOverlay';
import MenuPanel from './MenuPanel';
import TabIcon from './TabIcon';

const HALF_H = PILL_HEIGHT / 2;
const GLOW_SIZE = 200;

/**
 * The main pill (GH #96). Ported from the reference.
 *
 * Two nested animated views on purpose: the outer one carries the liquid deformation, the inner
 * one carries the width/height/radius morph into the menu panel. Combining them on a single view
 * makes the squeeze fight the stretch.
 */
export type PillTab = { icon: LucideIcon; label: string };

interface TabBarPillProps {
  circleIndex: number;
  /** Go to a destination that isn't on the bar — the menu rows' only job. Owned by LucidTabBar so
   *  a tab group and a plain path are navigated the same way here as they are from a slot. */
  onSelectDestination: (d: TabDestination) => void;
  /** Centre x of each slot — where a tap seeds its glow. */
  slotCenterXs: readonly number[];
  /** Live pill width. Halved for the liquid deformation's x axis and handed to each TabIcon for
   *  its collapse-to-centre, so both track a resize instead of a launch-time constant. */
  pillWidth: number;
  triggerReservedWidth: number;
  tabs: PillTab[];
  activeTab: number;
  // When set, the chevron circle wears this instead — the icon of the menu-only destination you're
  // parked on. See resolveActiveSlot in LucidTabBar.
  overflowIcon?: LucideIcon;
  onTabPress: (index: number) => void;
  onMenuNavigate: () => void;
  menuProgress: SharedValue<number>;
  // AnimatedStyle<ViewStyle>, not the reference's bare `AnimatedStyle`: unparameterised it unions
  // in TextStyle, whose `cursor` widens to string and stops satisfying ViewStyle under RN 0.85.
  // The generic form still admits the handle useAnimatedStyle actually returns.
  pillAnimatedStyle: AnimatedStyle<ViewStyle>;
  pillPressed: SharedValue<number>;
  overflowX: SharedValue<number>;
  overflowY: SharedValue<number>;
  touchX: SharedValue<number>;
  touchY: SharedValue<number>;
  glowProgress: SharedValue<number>;
  hoveredTab: SharedValue<number>;
  panGesture: ComposedGesture | GestureType;
}

export default function TabBarPill({
  tabs,
  circleIndex,
  onSelectDestination,
  slotCenterXs,
  pillWidth,
  triggerReservedWidth,
  activeTab,
  overflowIcon,
  onTabPress,
  onMenuNavigate,
  menuProgress,
  pillAnimatedStyle,
  pillPressed,
  overflowX,
  overflowY,
  touchX,
  touchY,
  glowProgress,
  hoveredTab,
  panGesture,
}: TabBarPillProps) {
  const animatedBorderRadius = useDerivedValue(() =>
    interpolate(menuProgress.get(), [0, 0.8], [PILL_BORDER_RADIUS, MENU_BORDER_RADIUS], 'clamp')
  );

  const halfW = pillWidth / 2;
  const pillGlassStyle = useAnimatedStyle(() => {
    // Deformation is suppressed once the menu is open — a 420pt panel that squashes when you
    // brush it reads as broken rather than playful.
    if (menuProgress.get() > 0.5) {
      return { transform: [{ translateX: 0 }, { translateY: 0 }, { scaleX: 1 }, { scaleY: 1 }] };
    }
    return liquidGlassTransform(pillPressed.get(), overflowX.get(), overflowY.get(), halfW, HALF_H);
  });

  return (
    <GestureDetector gesture={panGesture}>
      <Animated.View style={pillGlassStyle}>
        <Animated.View style={[styles.pill, pillAnimatedStyle, styles.pillSurface]}>
          <GlassMaterial borderRadius={animatedBorderRadius} style={styles.glassMaterial}>
            <View style={styles.iconsRow} accessibilityRole="tablist">
              {tabs.map((tab, index) => (
                <TabIcon
                  key={tab.label}
                  index={index}
                  icon={tab.icon}
                  // On a menu-only route the circle wears this destination icon beside its chevron
                  // and widens into a capsule. Undefined for every other slot, and for the circle
                  // whenever you're on a real tab (then it's just the chevron).
                  overflowIcon={index === circleIndex ? overflowIcon : undefined}
                  label={tab.label}
                  // The circle can now be the active slot (activeTab === CIRCLE_INDEX) — it takes
                  // the highlight while you're parked on a menu-only destination.
                  isActive={activeTab === index}
                  onPress={onTabPress}
                  menuProgress={menuProgress}
                  isCircle={index === circleIndex}
                  centerX={slotCenterXs[index] ?? 0}
                  pillWidth={pillWidth}
                  triggerWidth={triggerReservedWidth}
                  pillPressed={pillPressed}
                  touchX={touchX}
                  touchY={touchY}
                  glowProgress={glowProgress}
                  hoveredTab={hoveredTab}
                />
              ))}
            </View>
            {circleIndex >= 0 && (
              <MenuPanel
                menuProgress={menuProgress}
                onNavigate={onMenuNavigate}
                onSelectDestination={onSelectDestination}
              />
            )}
          </GlassMaterial>
          <GlowOverlay
            size={GLOW_SIZE}
            id="pillGlow"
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
  pill: {
    justifyContent: 'flex-start',
  },
  pillSurface: {
    overflow: 'hidden',
  },
  glassMaterial: {
    flex: 1,
    alignSelf: 'stretch',
    minWidth: 0,
  },
  iconsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    height: PILL_HEIGHT,
    paddingHorizontal: ICON_PADDING,
    paddingVertical: 4,
    gap: 0,
  },
});
