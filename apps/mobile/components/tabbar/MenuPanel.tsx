import { PanelBottom, Settings, type LucideIcon } from 'lucide-react-native';
import * as React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  type SharedValue,
} from 'react-native-reanimated';
import { useRouter } from 'expo-router';
import type { TabDestination } from '@/hooks/useTabSlots';
import GlassMaterial from './GlassMaterial';
import { COLORS, TAB_BAR_HORIZONTAL_PADDING } from './theme';
import { menuFanGeometry } from './menuFanGeometry';
import { selectionTick } from './haptics';

type FanAction = {
  key: string;
  label: string;
  icon: LucideIcon;
  selected: boolean;
  onPress: () => void;
};

function FanItem({
  action,
  index,
  count,
  geometry,
  progress,
  reducedMotion,
}: {
  action: FanAction;
  index: number;
  count: number;
  geometry: ReturnType<typeof menuFanGeometry>;
  progress: SharedValue<number>;
  reducedMotion: boolean;
}) {
  const Icon = action.icon;
  const offset = geometry.offsets[index];
  const animatedStyle = useAnimatedStyle(() => {
    // Nearest items open first; the final item settles with the parent spring.
    const delay = (count - 1 - index) * 0.035;
    const p = reducedMotion ? 1 : interpolate(progress.get(), [delay, 1], [0, 1], 'clamp');
    return {
      opacity: p,
      transform: [
        { translateX: -(1 - p) * offset },
        {
          translateY:
            (1 - p) *
            (geometry.scroll ? 20 : (count - 1 - index) * (geometry.rowHeight + geometry.gap) + 40),
        },
        { scale: 0.8 + p * 0.2 },
      ],
    };
  });
  return (
    <Animated.View
      pointerEvents="box-none"
      style={[{ height: geometry.rowHeight, marginRight: geometry.curve - offset }, animatedStyle]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={action.label}
        accessibilityState={{ selected: action.selected }}
        onPress={() => {
          selectionTick();
          action.onPress();
        }}
        style={({ pressed }) => [styles.item, pressed && styles.pressed]}>
        <View style={[styles.labelSurface, action.selected && styles.selectedLabel]}>
          <Text numberOfLines={2} style={styles.label}>
            {action.label}
          </Text>
        </View>
        <GlassMaterial borderRadius={24} style={styles.iconSurface}>
          <View style={[styles.icon, action.selected && styles.selectedIcon]}>
            <Icon size={22} color={COLORS.iconDefault} strokeWidth={2} />
          </View>
        </GlassMaterial>
      </Pressable>
    </Animated.View>
  );
}

/** Overflow destinations fan out independently of the stationary tab bar. */
export default function MenuPanel({
  menuProgress,
  items,
  activeKey,
  anchorX,
  bottom,
  onNavigate,
  onSelectDestination,
}: {
  menuProgress: SharedValue<number>;
  items: readonly TabDestination[];
  activeKey?: string;
  anchorX: number;
  bottom: number;
  onNavigate: () => void;
  onSelectDestination: (destination: TabDestination) => void;
}) {
  const router = useRouter();
  const { height, fontScale } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const actions: FanAction[] = [
    ...items.map((item) => ({
      ...item,
      selected: item.key === activeKey,
      onPress: () => onSelectDestination(item),
    })),
    {
      key: 'edit-tabs',
      label: 'Edit tab bar',
      icon: PanelBottom,
      selected: false,
      onPress: () => router.navigate('/tab-bar'),
    },
    {
      key: 'settings',
      label: 'Settings',
      icon: Settings,
      selected: false,
      onPress: () => router.navigate('/settings'),
    },
  ];
  const geometry = menuFanGeometry(actions.length, anchorX, height - bottom - 80, fontScale);
  const contents = actions.map((action, index) => (
    <FanItem
      key={action.key}
      action={{
        ...action,
        onPress: () => {
          onNavigate();
          action.onPress();
        },
      }}
      index={index}
      count={actions.length}
      geometry={geometry}
      progress={menuProgress}
      reducedMotion={reducedMotion}
    />
  ));
  return (
    <View
      pointerEvents="box-none"
      onAccessibilityEscape={onNavigate}
      style={[styles.container, { bottom, width: geometry.width, height: geometry.height }]}>
      {geometry.scroll ? (
        <ScrollView
          testID="fan-scroll"
          showsVerticalScrollIndicator={false}
          bounces={false}
          contentContainerStyle={{ gap: geometry.gap }}>
          {contents}
        </ScrollView>
      ) : (
        <View pointerEvents="box-none" style={{ gap: geometry.gap }}>
          {contents}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { position: 'absolute', left: TAB_BAR_HORIZONTAL_PADDING },
  item: {
    flex: 1,
    flexDirection: 'row',
    alignSelf: 'flex-end',
    maxWidth: '100%',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
  },
  pressed: { opacity: 0.65 },
  labelSurface: {
    flexShrink: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: 'rgba(28,28,30,0.96)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.border,
  },
  selectedLabel: { borderColor: 'rgba(255,255,255,0.55)' },
  label: {
    color: COLORS.textPrimary,
    fontSize: 15,
    fontWeight: '500',
    textAlign: 'right',
  },
  iconSurface: { width: 48, height: 48, flexShrink: 0 },
  icon: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  selectedIcon: { backgroundColor: COLORS.surfaceHover },
});
