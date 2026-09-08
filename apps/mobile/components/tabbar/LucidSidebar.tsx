import * as React from 'react';
import { useCallback, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { usePathname } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/js-tabs';

import { useTabSlots } from '@/hooks/useTabSlots';
import GlassMaterial from './GlassMaterial';
import { LucidCapsule } from './LucidCapsule';
import SidebarRail, { type RailTab } from './SidebarRail';
import { findDestination, useDestinationNavigator } from './navigation';
import { RAIL_WIDTH, computeRailGeometry } from './railGeometry';
import { ACCESSORY_HEIGHT, TAB_BAR_GAP, TAB_BAR_HORIZONTAL_PADDING } from './theme';

/**
 * The wide-screen chrome: a glass rail down the leading edge, with Lucid's capsule under it.
 *
 * The same design as `LucidTabBar` laid out along the other axis, not a different one. What makes
 * it markedly simpler is that a rail has room for every destination: there is no overflow, so no
 * chevron trigger, no menu panel to morph into, and no dismiss backdrop, which is most of what the
 * bar's length is. The parts that carry the identity are shared outright rather than
 * reimplemented: the glass, the glow, the deformation, the capsule, and the navigation.
 *
 * The rail shows everything, so the tab-bar editor means ORDER here rather than membership. That
 * falls out of concatenating the person's arrangement with the rest of the catalog, and it means
 * an arrangement made on a phone still reads the way they meant it on a tablet.
 */
export function LucidSidebar({
  state,
  navigation,
  insets,
  showLucid,
  onLucidPress,
  stopAction,
  accessory,
}: Pick<BottomTabBarProps, 'state' | 'navigation'> & {
  insets: { top: number; left: number };
  showLucid: boolean;
  onLucidPress: () => void;
  stopAction?: (() => void) | null;
  accessory?: ReactNode;
}) {
  const pathname = usePathname();
  const { destinations, overflow } = useTabSlots();

  // Their order, then everything else in catalog order. The bar splits these into slots and an
  // overflow menu; the rail has room for the lot, so the split only decides what comes first.
  const railDestinations = useMemo(() => [...destinations, ...overflow], [destinations, overflow]);
  const geometry = useMemo(
    () => computeRailGeometry(railDestinations.length),
    [railDestinations.length]
  );
  const tabs = useMemo<RailTab[]>(
    () => railDestinations.map((d) => ({ icon: d.icon, label: d.label })),
    [railDestinations]
  );

  const activeName = state.routes[state.index]?.name;
  const activeTab = findDestination(pathname, activeName, railDestinations);

  // No `onBeforeNavigate`: the rail has no overlay of its own to dismiss yet. The expanded state
  // does, and this is where its collapse goes when it lands, ahead of every early return inside
  // the navigator for the reason spelled out there.
  const goToDestination = useDestinationNavigator({ state, navigation });
  const setActiveTab = useCallback(
    (index: number) => {
      const d = railDestinations[index];
      if (d) goToDestination(d);
    },
    [railDestinations, goToDestination]
  );

  // Owned here rather than inside SidebarRail so the glow spans the whole capsule rather than
  // restarting per slot, exactly as the pill does it.
  const railPressed = useSharedValue(0);
  const overflowX = useSharedValue(0);
  const overflowY = useSharedValue(0);
  const touchX = useSharedValue(RAIL_WIDTH / 2);
  const touchY = useSharedValue(0);
  const glowProgress = useSharedValue(0);
  const hoveredTab = useSharedValue(-1);

  const stopping = stopAction != null;

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.wrap,
        // Anchored under the status bar and inside the safe area, which on a landscape tablet is
        // a real left inset rather than zero.
        {
          top: insets.top + TAB_BAR_HORIZONTAL_PADDING,
          left: insets.left + TAB_BAR_HORIZONTAL_PADDING,
        },
      ]}>
      <SidebarRail
        tabs={tabs}
        activeTab={activeTab}
        onTabPress={setActiveTab}
        slotCenterYs={geometry.centerYs}
        railHeight={geometry.railHeight}
        railPressed={railPressed}
        overflowX={overflowX}
        overflowY={overflowY}
        touchX={touchX}
        touchY={touchY}
        glowProgress={glowProgress}
        hoveredTab={hoveredTab}
      />

      {/* Directly under the rail rather than pinned to the bottom of the screen: on the bar these
          two sit side by side as twins, and splitting them to opposite ends of a tablet would read
          as two unrelated controls. `useChromeMode` guarantees the pair fits before a rail is
          chosen at all, so there is no arrangement where this runs off the bottom edge. */}
      {showLucid || stopping ? (
        <View style={styles.capsule}>
          <LucidCapsule onLucidPress={onLucidPress} stopAction={stopAction} />
        </View>
      ) : null}

      {/* Wider than the rail on purpose. It renders a line of text, which a 56pt column cannot
          hold, and nothing about a floating glass capsule requires it to match the column it hangs
          under. Its `Host` needs a definite width and a short fixed height or the line overflows. */}
      {accessory ? (
        <GlassMaterial borderRadius={ACCESSORY_HEIGHT / 2} style={styles.accessory}>
          {accessory}
        </GlassMaterial>
      ) : null}
    </View>
  );
}

const ACCESSORY_WIDTH = 280;

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    alignItems: 'flex-start',
  },
  capsule: {
    marginTop: TAB_BAR_GAP,
  },
  accessory: {
    width: ACCESSORY_WIDTH,
    height: ACCESSORY_HEIGHT,
    marginTop: TAB_BAR_GAP,
  },
});
