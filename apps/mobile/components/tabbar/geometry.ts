/**
 * Layout and motion constants for the custom tab bar.
 *
 * Not in `components/native/` on purpose — everything under there is @expo/ui SwiftUI, and this
 * bar is deliberately plain RN so iOS, Android and web render the same thing (GH #96).
 *
 * The motion numbers are the tuned ones from the rnmotion.dev Linear tab bar writeup. They're
 * interdependent — the squeeze curve in particular reads as broken if its four points move — so
 * treat them as a set rather than individually adjustable knobs.
 *
 * Nothing here reads `Dimensions` at module scope: the bar has to survive rotation, iPad split
 * view and a resizing web window, so every width-dependent value is a function of a width passed
 * in from `useWindowDimensions` at render time.
 */

export const H_PADDING = 16;
export const GAP = 12;

export const PILL_HEIGHT = 52;
export const PILL_RADIUS = 26;
/** Icon circle inset inside the pill — the indicator that slides between tabs. */
export const CIRCLE_SIZE = PILL_HEIGHT - 8;
export const ICON_PADDING = 4;

/** Lucid rides in its own capsule, detached from the main pill (GH #96). Square, pill height. */
export const LUCID_CAPSULE_SIZE = 52;

/** Gap between the bar and the bottom safe-area edge. */
export const BAR_BOTTOM_MARGIN = 12;

/**
 * The Lucid status strip that rides above the pill.
 *
 * Short on purpose: the accessory renders a single line, and its own comment notes that the
 * height — not wrapping — is what constrains it, so a taller slot doesn't buy a second line, it
 * just lets the first one float. Deliberately NOT part of BAR_RESERVED: the strip comes and goes
 * with streaming turns, and reserving space for it permanently would leave a gap above the bar
 * whenever nothing is running.
 */
export const ACCESSORY_HEIGHT = 44;

/**
 * Vertical space the bar occupies above the safe-area inset.
 *
 * This is the single source of truth for "how much room does the tab bar need", and
 * `(tabs)/_layout.tsx` adds it to the bottom safe-area inset for everything below it. It replaces
 * three separately-drifting constants that each encoded the old native bar's height by hand:
 * `TAB_BAR_HEIGHT = 68` in the Dashboard and a bare `60` in both the Toast and the voice FAB.
 *
 * It matters more than it looks. The native `UITabBarController` propagated its own height into
 * the safe-area insets, and the five screens that render a SwiftUI `List` inside a `Host` have no
 * bottom padding of their own — they rely entirely on SwiftUI reading that inset. A JS bar is an
 * ordinary RN view and contributes nothing, so without this every one of those lists would scroll
 * its last row underneath the bar, with no error and nothing visible until you scrolled to the
 * end.
 */
export const BAR_RESERVED = PILL_HEIGHT + BAR_BOTTOM_MARGIN;

/** Trailing reservation inside the pill for the overflow (`⋯`) trigger. */
export const MENU_TRIGGER_WIDTH = 22;

/** Past this width the bar stops stretching and centres — a full-bleed pill on an iPad reads as
 *  a blown-up phone app. Matches the readable-content column the rest of the app settled on. */
export const MAX_BAR_WIDTH = 560;

export const MENU_RADIUS = 38;
export const MENU_ITEM_HEIGHT = 48;
/** Menu panel height, sized to its contents rather than the reference's fixed 420. */
export function menuHeight(itemCount: number) {
  return MENU_ITEM_HEIGHT * itemCount + 24;
}

/**
 * Total width the bar occupies, clamped so it centres rather than stretches on a large screen.
 *
 * Marked as a worklet because `zoneAtX` runs on the UI thread during a drag and reaches this
 * through `tabZoneWidth` → `pillWidth`. Worklets can only call other worklets synchronously, so
 * the whole chain has to be marked, not just the entry point.
 */
export function barWidth(windowWidth: number) {
  'worklet';
  return Math.min(windowWidth - H_PADDING * 2, MAX_BAR_WIDTH);
}

/** The main pill's width — everything except Lucid's detached capsule and the gap before it. */
export function pillWidth(windowWidth: number) {
  'worklet';
  return barWidth(windowWidth) - LUCID_CAPSULE_SIZE - GAP;
}

/**
 * Horizontal zones the pill is divided into, one per navigable tab.
 *
 * The reference hardcodes three; ours has to survive Messages landing (Lucidity #242) and
 * whatever follows, so the zone width is derived from the tab count instead. `tabCount` is the
 * number of *routes* in the pill — the overflow trigger isn't one, it owns the trailing strip.
 */
export function tabZoneWidth(windowWidth: number, tabCount: number) {
  'worklet';
  const start = ICON_PADDING;
  const end = pillWidth(windowWidth) - ICON_PADDING - MENU_TRIGGER_WIDTH;
  return (end - start) / Math.max(1, tabCount);
}

/** Center x of each tab zone, plus the overflow trigger's center as the final entry. */
export function tabCenterXs(windowWidth: number, tabCount: number) {
  const zone = tabZoneWidth(windowWidth, tabCount);
  const centers = Array.from({ length: tabCount }, (_, i) => ICON_PADDING + zone * (i + 0.5));
  return [...centers, pillWidth(windowWidth) - ICON_PADDING - CIRCLE_SIZE / 2];
}

/** Which zone a touch at `x` falls in, or -1 outside the tab strip. */
export function zoneAtX(x: number, windowWidth: number, tabCount: number) {
  'worklet';
  const zone = tabZoneWidth(windowWidth, tabCount);
  const index = Math.floor((x - ICON_PADDING) / zone);
  return index >= 0 && index < tabCount ? index : -1;
}

export const SPRING = { damping: 24, stiffness: 170, mass: 1 } as const;
export const SPRING_BOUNCY = { damping: 22, stiffness: 250, mass: 0.6 } as const;
export const SPRING_MENU_OPEN = { damping: 14, stiffness: 170, mass: 0.7 } as const;
export const SPRING_MENU_CLOSE = { damping: 22, stiffness: 120, mass: 0.9 } as const;

/** Pressed scale, applied before any directional deformation. */
export const PRESS_SCALE = 1.02;

export const MAX_PULL = 60;
export const MAX_STRETCH = 0.1;
export const MAX_COMPRESS = 0.12;

/** Drag far enough past the pill's top edge and the menu opens instead of switching tabs. */
export const MENU_DRAG_THRESHOLD = -50;
/** Pan has to travel this far before it counts as a drag rather than a tap. */
export const PAN_MIN_DISTANCE = 10;

/** scaleX keyframes for the pill morphing into the menu panel. Do not retune piecemeal. */
export const SQUEEZE_INPUT = [0, 0.15, 0.5, 0.85] as const;
export const SQUEEZE_OUTPUT = [1, 0.7, 0.85, 1] as const;

/** Menu items cascade in on entry and snap out in reverse on exit. */
export const MENU_STAGGER_IN = 40;
export const MENU_ITEM_DURATION_IN = 250;
export const MENU_STAGGER_OUT = 10;
export const MENU_ITEM_DURATION_OUT = 80;

/**
 * Rubber-banding: overflow past the pill's edge is damped asymptotically toward MAX_PULL, so the
 * pill never runs away from your finger no matter how far you drag.
 */
export function dampedOverflow(overflow: number) {
  'worklet';
  const sign = overflow < 0 ? -1 : 1;
  const magnitude = Math.abs(overflow);
  return sign * MAX_PULL * (1 - 1 / (magnitude / MAX_PULL + 1));
}
