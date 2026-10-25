import * as React from 'react';
import { useWindowDimensions } from 'react-native';

import {
  ICON_PADDING,
  LUCID_BUTTON_SIZE,
  MENU_ITEM_HEIGHT,
  PILL_HEIGHT,
  TAB_BAR_GAP,
  TAB_BAR_HORIZONTAL_PADDING,
} from './theme';

/**
 * The bottom bar's HORIZONTAL layout: how wide the pill is, where its slots sit, and how much room
 * the bar asks the screens above it to leave.
 *
 * Split out from `theme` so the wide-screen rail can share the material and the motion without
 * inheriting a row's worth of arithmetic it has no use for. `railGeometry` is the vertical twin;
 * neither imports the other, and anything they genuinely share moves up into `theme`.
 */

export const TAB_BAR_BOTTOM_PADDING = 8;

/** Comfortable touch targets without spreading the iPad's destinations across the screen. */
export const EXPANDED_BAR_SLOT_WIDTH = 48;

/**
 * How far the bar dips into the bottom safe area.
 *
 * The home-indicator inset is sized for content that must not be obscured, which is generous for
 * a floating bar you're meant to touch — sitting fully clear of it leaves the bar looking like it
 * has drifted up the screen. Clamped at the use site so a device with no inset can't push the bar
 * off the bottom edge.
 */
export const BAR_SAFE_AREA_OVERLAP = 20;

/** Header row plus its bottom padding. */
const MENU_HEADER_BLOCK = 46;
/** Divider plus its bottom padding. */
const MENU_DIVIDER_BLOCK = 9;
/** Panel's own top padding, plus the same again at the bottom so the last row isn't flush. */
const MENU_V_PADDING = 32;
/** Deliberate empty space below the last row. Not needed for layout — the panel reads better
 *  with room under the list than as a box shrink-wrapped to its contents. */
const MENU_BOTTOM_GAP = 100;

/**
 * How tall the pill expands to, sized to its contents rather than the reference's flat 420.
 *
 * A function of the row count, because the count is now a runtime value: switching a tab slot off
 * adds a row here. It used to be a constant derived from a hand-maintained MENU_ITEM_COUNT, which
 * had already drifted to 4 against 5 real rows — the panel was drawing a row shorter than its list
 * and the last one sat outside the glass, which reads as a rendering bug rather than a stale number.
 */
export function menuHeight(itemCount: number): number {
  return (
    MENU_HEADER_BLOCK +
    MENU_DIVIDER_BLOCK +
    MENU_ITEM_HEIGHT * itemCount +
    MENU_V_PADDING +
    MENU_BOTTOM_GAP
  );
}

/**
 * The bar's live measurements.
 *
 * Everything here changes under the app rather than being fixed at launch: a rotation, an iPad
 * Split View drag or a Stage Manager resize all move these while the bar stays mounted. Read them
 * through this hook and never cache the result across renders.
 */
export type BarMetrics = {
  /** Screen width less the bar's own horizontal padding — what the pill and the Lucid capsule
   *  share between them. */
  totalWidth: number;
  /** The pill alone, i.e. everything the capsule and the gap don't take. Slot geometry, the
   *  icons' collapse-to-centre and the drag's hit-testing are all measured against this. */
  pillWidth: number;
  /**
   * How tall the bar's container grows while the menu is open, so a dismiss backdrop has
   * something to fill.
   *
   * The backdrop can't be a sibling of `<Tabs>` in the shell — anything rendered after it sits
   * above the bar and swallows every tap meant for the pill. And it can't be sized with `top: 0`
   * either: react-navigation's tab-bar slot collapses to zero height once our root is absolutely
   * positioned, so `top: 0; bottom: 0` against it resolves to nothing. An explicit height is the
   * one thing that reliably spans the screen from inside that slot.
   */
  backdropHeight: number;
};

export function useBarMetrics(): BarMetrics {
  const { width, height } = useWindowDimensions();
  return React.useMemo(() => {
    const totalWidth = width - 2 * TAB_BAR_HORIZONTAL_PADDING;
    return {
      totalWidth,
      pillWidth: totalWidth - TAB_BAR_GAP - LUCID_BUTTON_SIZE,
      backdropHeight: height,
    };
  }, [width, height]);
}

// --- Tab zones ---

export const TABS_START = ICON_PADDING;
export const MENU_DRAG_THRESHOLD = -50;

export type SlotGeometry = {
  /** The pill width this geometry was computed against. Carried alongside the slots so a consumer
   *  measuring against the pill (the icons' collapse-to-centre, the drag's right edge) reads the
   *  same live width the slots were spaced with, rather than re-deriving it and drifting. */
  pillWidth: number;
  slotCount: number;
  circleIndex: number;
  /** Every slot that is a destination — i.e. all of them but the circle. */
  tabCount: number;
  /**
   * The trigger slot's fixed width — deliberately equal to a destination tab's zone, so the slots
   * space evenly and the lone chevron doesn't sit in a wider gap than the tab icons do. Making
   * "trigger width == tab-zone width" hold is just an even split of the row into `slotCount` slots.
   *
   * Reserved in both trigger states (chevron circle / icon-plus-chevron capsule), so the footprint
   * never changes and the tabs don't reflow as you move on and off a menu-only route.
   */
  triggerReservedWidth: number;
  /** Destination slots flex and share what the fixed-width trigger leaves; the same split the
   *  flexbox row in TabBarPill arrives at, which is what keeps these zones over their icons. */
  tabZoneWidth: number;
  /** Left edge of each slot. Hit-testing walks these backwards, so the last slot absorbs the
   *  trailing padding — nothing inside the pill is dead to a drag. */
  starts: readonly number[];
  /** Centre x of each slot: where a tap's glow is seeded, and what the icons collapse away from
   *  when the pill morphs into the panel. */
  centerXs: readonly number[];
};

/**
 * Slot geometry for whichever slots are actually on the bar.
 *
 * A function rather than a set of module constants because the bar is no longer a fixed five:
 * someone who doesn't code turns Code off and the remaining slots have to re-space, re-seed their
 * glows and re-hit-test the drag. All of that falls out of `routes.length`, so it only had to stop
 * being computed once at module load.
 *
 * Pure and cheap — memoize at the call site rather than caching here. `pillWidth` is passed in
 * rather than read from a constant for the same reason the count is: it changes under the bar on
 * a rotation or a Split View resize, and stale geometry means the drag hit-tests zones that are no
 * longer under the icons they were drawn beneath.
 */
export function computeSlotGeometry(
  routes: readonly (string | null)[],
  pillWidth: number
): SlotGeometry {
  const slotCount = routes.length;
  const circleIndex = routes.indexOf(null);
  const tabCount = slotCount - (circleIndex === -1 ? 0 : 1);
  const triggerReservedWidth = circleIndex < 0 ? 0 : (pillWidth - 2 * ICON_PADDING) / slotCount;
  const tabZoneWidth =
    tabCount > 0 ? (pillWidth - 2 * ICON_PADDING - triggerReservedWidth) / tabCount : 0;

  const starts: number[] = [];
  const centerXs: number[] = [];
  let x = TABS_START;
  for (const route of routes) {
    const width = route === null ? triggerReservedWidth : tabZoneWidth;
    starts.push(x);
    centerXs.push(x + width / 2);
    x += width;
  }

  return {
    pillWidth,
    slotCount,
    circleIndex,
    tabCount,
    triggerReservedWidth,
    tabZoneWidth,
    starts,
    centerXs,
  };
}

/**
 * Vertical space the bar occupies above the safe-area inset.
 *
 * Single source of truth for "how much room does the tab bar need." Every tab scene runs
 * full-height so content scrolls *behind* the translucent bar, and each screen reserves this
 * footprint itself: the dashboard pads its `ScrollView`, the SwiftUI list screens add a
 * `ListBottomInset` row so their last row clears the bar, and the chat lifts its composer + fabs by
 * it (keyboard-aware). The Toast adds it too, since it mounts outside the tab shell entirely.
 *
 * It has to be paid in layout, not as a safe-area inset. The old native `UITabBarController`
 * shortened its scenes for us; a JS bar shortens nothing on its own, and a SwiftUI `List`/`Host`
 * reads UIKit's own safe area, so telling RN's safe-area context about the bar never reaches it.
 * That's why each surface reserves real space rather than relying on an inflated inset.
 */
export const BAR_RESERVED = PILL_HEIGHT + TAB_BAR_BOTTOM_PADDING - BAR_SAFE_AREA_OVERLAP;
