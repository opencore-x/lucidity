import * as React from 'react';
import { View, Pressable, Text, StyleSheet, useWindowDimensions } from 'react-native';
import { BlurView } from 'expo-blur';
import Animated from 'react-native-reanimated';
import { GestureDetector } from 'react-native-gesture-handler';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { TabBarIcon, type IconName } from './TabBarIcon';
import { useBarMotion } from './useBarMotion';
import {
  ACCESSORY_HEIGHT,
  BAR_BOTTOM_MARGIN,
  CIRCLE_SIZE,
  GAP,
  ICON_PADDING,
  LUCID_CAPSULE_SIZE,
  MENU_TRIGGER_WIDTH,
  PILL_HEIGHT,
  PILL_RADIUS,
  barWidth,
  pillWidth,
} from './geometry';
import { ACCENT, MUTED } from '../native/lucidChat';
import { FONTS } from '@/lib/fonts';

/**
 * The custom tab bar (GH #96).
 *
 * Deliberately plain RN rather than `@expo/ui` — the whole point of leaving `NativeTabs` is one
 * bar that renders the same on iOS, Android and web, and a SwiftUI tree can't do that. `expo-blur`
 * is the material instead of SwiftUI's `glassEffect` for the same reason.
 *
 * Shape is a main pill holding the navigable tabs plus an overflow trigger, and Lucid detached in
 * its own capsule beside it. Lucid is detached precisely because it is *not* a route: it fires the
 * voice overlay on whatever screen you're already reading. That's the thing `NativeTabs` could
 * never express — expo-router's native tabs navigator emits `tabPress` without
 * `canPreventDefault` and dispatches `JUMP_TO` regardless, so a native trigger cannot be tapped
 * without navigating.
 *
 * Absolutely positioned so it floats over content the way the iOS 26 glass bar did. Nothing
 * reserves space for it automatically — `(tabs)/_layout.tsx` inflates the safe-area bottom inset
 * by `BAR_RESERVED` so both RN scroll views and the SwiftUI `List`s inside `Host`s clear it.
 *
 * `insets` comes in as a prop rather than from `useSafeAreaInsets()` because the bar renders
 * *inside* that inflated provider — reading context here would double-count the bar's own height.
 */

type TabMeta = { label: string; icon: IconName };

/** Keyed by route name. Anything not listed here is skipped, which is how routes that live in the
 *  overflow menu (Today, Milestones, Notes) stay out of the pill. */
const TABS: Record<string, TabMeta> = {
  '(dashboard)': { label: 'Dash', icon: 'square.grid.2x2.fill' },
  '(projects)': { label: 'Projects', icon: 'folder.fill' },
  '(code)': { label: 'Code', icon: 'terminal.fill' },
  '(search)': { label: 'Search', icon: 'magnifyingglass' },
};

const ORDER = ['(dashboard)', '(projects)', '(code)', '(search)'];

export function LucidTabBar({
  state,
  navigation,
  insets,
  scheme,
  showLucid,
  onLucidPress,
  onMenuPress,
  onMenuOpen,
  menuOpen,
  accessory,
}: Pick<BottomTabBarProps, 'state' | 'navigation'> & {
  insets: { bottom: number };
  scheme: 'light' | 'dark';
  showLucid: boolean;
  onLucidPress: () => void;
  onMenuPress: () => void;
  onMenuOpen: () => void;
  menuOpen: boolean;
  accessory?: React.ReactNode;
}) {
  const { width } = useWindowDimensions();
  const total = barWidth(width);
  // Lucid's capsule only earns its width when voice is switched on; otherwise the pill takes the
  // whole bar rather than leaving a gap where a control used to be.
  const pill = showLucid ? pillWidth(width) : total;

  const routes = ORDER.filter((name) => state.routes.some((r) => r.name === name));
  const activeName = state.routes[state.index]?.name;
  const activeIndex = Math.max(0, routes.indexOf(activeName ?? ''));

  const onTabPress = React.useCallback(
    (name: string) => {
      const route = state.routes.find((r) => r.name === name);
      if (!route) return;
      const event = navigation.emit({
        type: 'tabPress',
        target: route.key,
        canPreventDefault: true,
      });
      // Unlike the native navigator, the JS one honours preventDefault — which is what makes a
      // non-navigating slot possible at all. Kept here so tab screens can intercept later.
      if (!event.defaultPrevented) {
        navigation.navigate(route.name);
      }
    },
    [navigation, state.routes]
  );

  const onCommit = React.useCallback(
    (index: number) => {
      const name = routes[index];
      if (name) onTabPress(name);
    },
    [routes, onTabPress]
  );

  const { gesture, pillStyle, indicatorStyle, glowStyle } = useBarMotion({
    width,
    tabCount: routes.length,
    activeIndex,
    onCommit,
    onOpenMenu: onMenuOpen,
  });

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.wrap,
        { bottom: insets.bottom + BAR_BOTTOM_MARGIN, width: total, left: (width - total) / 2 },
      ]}>
      {/* Rides above the pill, where the native BottomAccessory used to sit. That container
          supplied the Liquid Glass itself, which is why LucidAccessory draws no background of its
          own — so the material has to come from here now. It also renders a `Host` with
          `flex: 1`, so the slot needs a definite width and a short, fixed height or the single
          line inside it overflows. */}
      {accessory ? (
        <BlurView
          intensity={80}
          tint={scheme === 'dark' ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight'}
          style={[styles.accessory, { width: total }]}>
          {accessory}
        </BlurView>
      ) : null}
      <View style={styles.row}>
        <GestureDetector gesture={gesture}>
          <Animated.View style={[styles.pillWrap, { width: pill }, pillStyle]}>
            <BlurView
              intensity={80}
              tint={scheme === 'dark' ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight'}
              accessibilityRole="tablist"
              style={[styles.pill, { width: pill }]}>
              {/* Behind the icons: the indicator that tracks your finger across zones, and the ripple
            that expands from the release point once a tab commits. */}
              <Animated.View
                pointerEvents="none"
                style={[styles.indicator, { backgroundColor: ACCENT + '26' }, indicatorStyle]}
              />
              <Animated.View
                pointerEvents="none"
                style={[styles.glow, { backgroundColor: ACCENT }, glowStyle]}
              />
              {routes.map((name) => {
                const meta = TABS[name];
                const focused = name === activeName;
                return (
                  <Pressable
                    key={name}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: focused }}
                    accessibilityLabel={meta.label}
                    onPress={() => onTabPress(name)}
                    style={styles.tab}>
                    <TabBarIcon
                      name={meta.icon}
                      size={20}
                      color={focused ? ACCENT : MUTED}
                      scheme={scheme}
                    />
                    <Text
                      style={[styles.label, { color: focused ? ACCENT : MUTED }]}
                      numberOfLines={1}>
                      {meta.label}
                    </Text>
                  </Pressable>
                );
              })}
              {/* The overflow trigger. Not a route — it owns the pill's trailing strip and opens the
            menu in place, which is the other thing a native trigger could never do. */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="More destinations"
                accessibilityState={{ expanded: menuOpen }}
                onPress={onMenuPress}
                // The visible strip is narrower than Apple's 44pt minimum and can't grow without
                // stealing width from the tabs, so the touch target is padded beyond the paint.
                hitSlop={{ top: 0, bottom: 0, left: 8, right: 8 }}
                style={styles.menuTrigger}>
                <TabBarIcon
                  name="ellipsis"
                  size={18}
                  color={menuOpen ? ACCENT : MUTED}
                  scheme={scheme}
                />
              </Pressable>
            </BlurView>
          </Animated.View>
        </GestureDetector>

        {showLucid ? (
          <BlurView
            intensity={80}
            tint={scheme === 'dark' ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight'}
            style={styles.lucid}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Ask Lucid"
              onPress={onLucidPress}
              style={styles.lucidPress}>
              <TabBarIcon name="waveform" size={24} color={ACCENT} scheme={scheme} />
            </Pressable>
          </BlurView>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    gap: GAP,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: GAP,
  },
  accessory: {
    height: ACCESSORY_HEIGHT,
    borderRadius: ACCESSORY_HEIGHT / 2,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  // The deformation lives on the wrapper rather than the BlurView: scaling a blur surface
  // directly resamples the material and makes the backdrop visibly crawl.
  pillWrap: {
    height: PILL_HEIGHT,
    borderRadius: PILL_RADIUS,
  },
  pill: {
    height: PILL_HEIGHT,
    borderRadius: PILL_RADIUS,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
  },
  indicator: {
    position: 'absolute',
    left: 0,
    width: CIRCLE_SIZE,
    height: CIRCLE_SIZE,
    borderRadius: CIRCLE_SIZE / 2,
  },
  glow: {
    position: 'absolute',
    left: 0,
    width: CIRCLE_SIZE,
    height: CIRCLE_SIZE,
    borderRadius: CIRCLE_SIZE / 2,
  },
  tab: {
    flex: 1,
    height: PILL_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
  },
  menuTrigger: {
    width: MENU_TRIGGER_WIDTH + ICON_PADDING * 2,
    height: PILL_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontFamily: FONTS.medium,
    fontSize: 10,
  },
  lucid: {
    width: LUCID_CAPSULE_SIZE,
    height: LUCID_CAPSULE_SIZE,
    borderRadius: LUCID_CAPSULE_SIZE / 2,
    overflow: 'hidden',
  },
  lucidPress: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
