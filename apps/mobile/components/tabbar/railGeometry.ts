import { ICON_PADDING, LUCID_BUTTON_SIZE, TAB_BAR_GAP, TAB_BAR_HORIZONTAL_PADDING } from './theme';

/**
 * The wide-screen rail's VERTICAL layout: how tall the capsule is, where its slots sit, and how
 * much room it asks the screens beside it to leave.
 *
 * Vertical twin of `barGeometry`, and deliberately not an axis-generic version of it. The two
 * layouts differ in more than which coordinate they count along — the bar has a fixed footprint
 * and hides its surplus destinations behind a chevron, the rail is as tall as its list and shows
 * all of them — so a shared implementation would be a pile of branches rather than one idea. What
 * they genuinely have in common lives in `theme`, and neither file imports the other.
 */

/**
 * Locked to the Lucid capsule's size, exactly as `LUCID_BUTTON_SIZE` is locked to `PILL_HEIGHT`
 * on the bar. The two sit in one column, so any mismatch shows as a stepped edge down the side of
 * the screen — the same reason the bar's twins share a height.
 */
export const RAIL_WIDTH = LUCID_BUTTON_SIZE;

export const RAIL_BORDER_RADIUS = RAIL_WIDTH / 2;

/** One destination's slot. A little under the bar's 56 because a vertical run of them reads
 *  taller than a horizontal run of the same number reads wide. */
export const RAIL_SLOT_HEIGHT = 52;

/**
 * How much horizontal room the rail takes from the screens beside it: its own width plus the
 * margin it floats on.
 *
 * The COLLAPSED width only, which is the whole reason the expanded rail is an overlay rather than
 * a wider column. A reserved width that animates would mean every screen beside it animating its
 * own leading inset in lockstep, on every frame of a spring, several of them SwiftUI `Host` trees
 * — which is exactly the arrangement where a host relayout slides its contents over the section
 * below it. Reserved space stays a constant; the expanded state floats over content and dismisses
 * against a backdrop, the same way the bar's menu panel already does.
 */
export const RAIL_RESERVED = TAB_BAR_HORIZONTAL_PADDING + RAIL_WIDTH;

export type RailGeometry = {
  slotCount: number;
  /** The destination capsule alone, without the Lucid capsule under it. */
  railHeight: number;
  /** Top edge of each slot, for hit-testing a drag down the rail. */
  starts: readonly number[];
  /** Centre y of each slot: where a tap's glow is seeded. The vertical counterpart of the bar's
   *  `centerXs`, and the reason `GlowOverlay` needed nothing changing for the rail. */
  centerYs: readonly number[];
};

/**
 * Slot geometry for the rail's destinations.
 *
 * Simpler than the bar's because every slot is the same height: the rail shows everything, so
 * there is no trigger slot to reserve a different width for and no overflow to hide behind it.
 */
export function computeRailGeometry(slotCount: number): RailGeometry {
  const starts: number[] = [];
  const centerYs: number[] = [];
  let y = ICON_PADDING;
  for (let i = 0; i < slotCount; i++) {
    starts.push(y);
    centerYs.push(y + RAIL_SLOT_HEIGHT / 2);
    y += RAIL_SLOT_HEIGHT;
  }
  return {
    slotCount,
    railHeight: slotCount * RAIL_SLOT_HEIGHT + 2 * ICON_PADDING,
    starts,
    centerYs,
  };
}

/**
 * Total height the rail's column needs: the destination capsule, the gap, and Lucid's capsule
 * under it.
 *
 * What decides whether a wide canvas gets a rail at all. A window can be wide enough for one and
 * too short to hold it — Stage Manager resizes to arbitrary shapes, and the catalog grows — and a
 * rail whose last destinations run off the bottom edge is worse than the bar it replaced. See
 * `useChromeMode`.
 */
export function railStackHeight(slotCount: number): number {
  return computeRailGeometry(slotCount).railHeight + TAB_BAR_GAP + LUCID_BUTTON_SIZE;
}
