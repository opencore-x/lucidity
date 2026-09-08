import * as React from 'react';
import { useWindowDimensions } from 'react-native';
import { interpolate } from 'react-native-reanimated';

/**
 * Layout, theme and motion constants for the custom tab bar (GH #96).
 *
 * Ported from SchroederNathan/linear-tab-bar, kept close to the original on purpose: the first
 * pass is a faithful port so the material and motion match the reference, and Lucidity's own
 * styling gets layered on afterwards. Numbers here are interdependent — the squeeze curve in
 * particular reads as broken if its four points move — so treat them as a set.
 *
 * Shape mapping from the reference to ours:
 *
 *   reference                          ours
 *   ---------                          ----
 *   3 switchable tabs                  4 destinations (Dash, Code, Projects, Search)
 *   in-pill circle (index 3, chevron)  the overflow trigger, chevron kept
 *   detached search button             Lucid's detached capsule
 *
 * Everything width-derived is a function of LIVE window size rather than a module constant. The
 * reference reads `Dimensions.get('window')` once at module scope and we ported that verbatim,
 * which was harmless on a portrait-locked iPhone and wrong everywhere else: the pill kept its
 * launch-time width through a rotation or a Split View resize, so the drag hit-zones stopped
 * matching the icons they were drawn under. `useBarMetrics` is the replacement.
 */

export const TAB_BAR_HORIZONTAL_PADDING = 16;
export const TAB_BAR_GAP = 12;

export const PILL_HEIGHT = 56;
export const PILL_BORDER_RADIUS = PILL_HEIGHT / 2;

export const ICON_SIZE = 22;
export const ICON_STROKE_WIDTH = 3;
export const ICON_PADDING = 4;

/** The reference's search button; ours holds Lucid. Locked to the pill's height so the two stay
 *  twins — they sit side by side, bottom-aligned, and any height mismatch shows at once. */
export const LUCID_BUTTON_SIZE = PILL_HEIGHT;

export const TAB_BAR_BOTTOM_PADDING = 8;

/**
 * How far the bar dips into the bottom safe area.
 *
 * The home-indicator inset is sized for content that must not be obscured, which is generous for
 * a floating bar you're meant to touch — sitting fully clear of it leaves the bar looking like it
 * has drifted up the screen. Clamped at the use site so a device with no inset can't push the bar
 * off the bottom edge.
 */
export const BAR_SAFE_AREA_OVERLAP = 20;

export const MENU_BORDER_RADIUS = 38;
export const MENU_ITEM_HEIGHT = 48;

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

// --- Tab zones ---

/**
 * The pill's slots, left to right. `null` is the chevron circle — it toggles the menu rather than
 * navigating, so it has no route.
 *
 * The circle sits at the trailing edge, where the reference puts it. Centring it (and pushing Code
 * out to the tail) was tried and reverted: the four destinations read better in their own
 * uninterrupted run, with the one control that isn't a destination kept out at the end. Code takes
 * the second slot within that run — it and the Dashboard are most of what the bar gets used for.
 *
 * `TABS` in LucidTabBar.tsx carries the icon and label for each slot at the SAME index. Reorder
 * one without the other and every icon points at the wrong destination.
 */
export const SLOT_ROUTES: readonly (string | null)[] = [
  '(dashboard)',
  '(code)',
  // Chat took the slot Projects used to hold. Projects kept its MenuPanel row, which
  // was always there, so nothing was orphaned — but that also means Projects is now a
  // menu-ONLY destination and had to be added to `OVERFLOW_ICONS` in LucidTabBar.tsx,
  // or its screen lights no slot at all.
  '(chat)',
  '(search)',
  null,
];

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

export const CIRCLE_SIZE = PILL_HEIGHT - 8;

/** The small chevron the trigger wears beside a destination icon when it stands in for a menu-only
 *  route — smaller than a tab glyph so the icon leads and the chevron reads as a "this expands"
 *  hint (Linear does the same on its dropdown tab). */
export const TRIGGER_CHEVRON_SIZE = 16;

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
  const triggerReservedWidth = (pillWidth - 2 * ICON_PADDING) / slotCount;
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

// --- Theme ---

/**
 * The reference is dark-only, and so is this for now — the glass is built from white alphas over
 * a blur, which needs a dark backdrop to read. Making it scheme-aware is part of the re-skin, not
 * the port. Note the app's Deck cards are already deliberately dark in both schemes
 * (CARD_BG '#1C1C1E'), so a dark bar is at least consistent with them.
 */
export const COLORS = {
  background: '#0A0A0A',
  surface: 'rgba(255, 255, 255, 0.06)',
  surfaceHover: 'rgba(255, 255, 255, 0.12)',
  textPrimary: 'rgba(255, 255, 255, 0.9)',
  textSecondary: 'rgba(255, 255, 255, 0.4)',
  border: 'rgba(255, 255, 255, 0.12)',
  glassGradientTop: 'rgba(255, 255, 255, 0.11)',
  glassGradientBottom: 'rgba(255, 255, 255, 0.05)',
  accentBlue: '#3B82F6',
  /** systemRed, matching the stop fab this replaced in the chat's fab column. */
  stopRed: '#FF3B30',
  iconDefault: 'rgba(255, 255, 255, 0.9)',
  iconActive: 'rgba(255, 255, 255, 0.9)',
  borderGradientBright: 'rgba(255, 255, 255, 0.15)',
  borderGradientDim: 'rgba(255, 255, 255, 0.01)',
  borderGradientMedium: 'rgba(255, 255, 255, 0.06)',
} as const;

export const SPRING = { damping: 24, stiffness: 170, mass: 1 } as const;
export const SPRING_BOUNCY = { damping: 22, stiffness: 250, mass: 0.6 } as const;
export const SPRING_MENU_OPEN = { damping: 14, stiffness: 170, mass: 0.7 } as const;
export const SPRING_MENU_CLOSE = { damping: 22, stiffness: 120, mass: 0.9 } as const;

// --- Liquid glass ---

const MAX_PULL = 60;
const MAX_STRETCH = 0.1;
const MAX_COMPRESS = 0.12;

/**
 * Rubber-banding, not a scale animation. Overflow past the pill's edge is damped asymptotically
 * toward MAX_PULL so the shape never runs away from your finger, stretching along the drag axis
 * and pinching the perpendicular one. That asymmetry is what reads as liquid rather than zoomed.
 */
export function liquidGlassTransform(
  pressed: number,
  overflowX: number,
  overflowY: number,
  halfW: number,
  halfH: number
) {
  'worklet';

  const pressScale = interpolate(pressed, [0, 1], [1, 1.02]);

  const signX = overflowX < 0 ? -1 : 1;
  const dampedX = signX * MAX_PULL * (1 - 1 / (Math.abs(overflowX) / MAX_PULL + 1));
  const signY = overflowY < 0 ? -1 : 1;
  const dampedY = signY * MAX_PULL * (1 - 1 / (Math.abs(overflowY) / MAX_PULL + 1));

  const absDX = Math.abs(dampedX);
  const absDY = Math.abs(dampedY);

  const stretchX = interpolate(absDX, [0, MAX_PULL], [0, MAX_STRETCH], 'clamp');
  const stretchY = interpolate(absDY, [0, MAX_PULL], [0, MAX_STRETCH], 'clamp');

  const compressX = interpolate(absDY, [0, MAX_PULL], [0, MAX_COMPRESS], 'clamp');
  const compressY = interpolate(absDX, [0, MAX_PULL], [0, MAX_COMPRESS], 'clamp');

  return {
    transform: [
      { translateX: signX * halfW * stretchX },
      { translateY: signY * halfH * stretchY },
      { scaleX: pressScale * (1 + stretchX) * (1 - compressX) },
      { scaleY: pressScale * (1 + stretchY) * (1 - compressY) },
    ],
  };
}

/** The Lucid status strip that rides above the pill. Short on purpose — the accessory renders a
 *  single line, and height rather than wrapping is what constrains it. Deliberately not part of
 *  BAR_RESERVED: it comes and goes with streaming turns, so reserving space for it permanently
 *  would leave a gap above the bar whenever nothing is running. */
export const ACCESSORY_HEIGHT = 44;
