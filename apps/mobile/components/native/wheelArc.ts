import type { ViewStyle } from 'react-native';
import { interpolate, Extrapolation } from 'react-native-reanimated';

/**
 * The session wheel's geometry, shared by `RepoWheel.tsx` and `RepoWheel.android.tsx`.
 *
 * It lives in a third module rather than in either file because a `.android.tsx` cannot import
 * its own base name (it resolves back to itself), and because a copy of these numbers is exactly
 * the bug the derivation below is written to prevent: `R` is not a taste value, it is fixed by
 * `ITEM_H` and `DEG_PER_ITEM`, and a copy that drifts from either one splits the wheel into two
 * curves. Same reasoning as `deck/cardTokens.ts` and `monogramIdentity.ts`.
 */

export const ITEM_H = 36;
export const TICK_GREEN = '#34C759';
export const BUSY_YELLOW = '#FFCC00'; // a session with a live streaming turn

// ─────────────── Curved-arc wheel — ONE circle ───────────────
// Every row is pinned to a single circle of radius R centred to the LEFT of
// the text column: the row's left edge sits ON the circle (translateX/Y) and
// its baseline points along the local radius (rotateZ = θ). Positions and
// angles come from the same circle, so the list reads as one ribbon.
const SPREAD = 8; //        rows in the fan each side of the focus (~10–15 clearly visible)
const DEG_PER_ITEM = 5; //  arc angle per row → edge tilt = SPREAD*DEG_PER_ITEM = 40°. Raise for more wrap.
const RAD_PER_ITEM = (DEG_PER_ITEM * Math.PI) / 180;
// R is DERIVED, never hand-tuned: arc length per row must equal scroll distance
// per row (ITEM_H = R·Δθ). A free-floating R makes circular spacing fight the
// linear layout — that's what split the wheel into two curves.
const R = ITEM_H / RAD_PER_ITEM; // ≈ 412.5px @ 36px rows, 5°/row. Edge bow = R(1−cos40°) ≈ 96px.
const DRUM_PER_ITEM = 0; // optional 3D recede per row (deg). Up to ~2 is safe now: rotateX
//                          pivots about the row's own left-centre line (transformOrigin),
//                          squishing text vertically without bending a second curve.
const PERSPECTIVE = 900; // only matters when DRUM_PER_ITEM > 0
export const FONT_SIZE = 17; //    small = elegant, more items fit
export const PAD_LEFT = 64; //     indent from the left edge — gives the ~96px edge bow room to breathe
const CENTER_SCALE = 1.0;
const EDGE_SCALE = 0.62; // keep edges readable
// ──────────────────────────────────────────────────────────────

/**
 * Where one row sits on the arc, given its signed distance from the focus in rows
 * (0 = centred, ±1 = the next row up/down).
 *
 * `'worklet'` because both callers run this inside `useAnimatedStyle`, on the UI runtime.
 * Worklets 0.10 refuses the cross-runtime call that 3.x tolerated, so an un-annotated helper
 * here would compile, lint and typecheck and then die on first render with "Tried to
 * synchronously call a Remote Function".
 */
export function arcStyle(d: number): { opacity: number; transform: ViewStyle['transform'] } {
  'worklet';
  const dc = Math.max(-SPREAD, Math.min(SPREAD, d)); // clamp to the visible fan
  const a = Math.abs(dc) / SPREAD; //                   0 at centre → 1 at the edge

  const theta = dc * DEG_PER_ITEM; //                   row's angle on the circle (degrees)
  const rad = dc * RAD_PER_ITEM;

  // Circle centred at (−R, 0) relative to the focused row's left edge:
  //   x(θ) = −R·(1 − cosθ)      y(θ) = R·sinθ
  // Rows are laid out linearly at dc·ITEM_H, so translateY re-projects
  // linear layout Y onto circular Y. rotateZ = θ aligns the baseline with
  // the local radius of the SAME circle → position + tilt = one arc.
  const translateX = -R * (1 - Math.cos(rad));
  const translateY = R * Math.sin(rad) - dc * ITEM_H;
  const rotateZ = theta; //                             must be exactly θ — any gain ≠ 1 splits the curves again
  const rotateX = -dc * DRUM_PER_ITEM; //               3D cylinder recede (0 = flat)
  const scale = interpolate(a, [0, 1], [CENTER_SCALE, EDGE_SCALE], Extrapolation.CLAMP);
  const opacity = interpolate(a, [0, 0.35, 0.9, 1], [1, 0.9, 0.2, 0], Extrapolation.CLAMP);

  return {
    opacity,
    transform: [
      { perspective: PERSPECTIVE }, // first, so any 3D rotateX renders with depth
      { translateX }, //             move the left-edge anchor onto the circle…
      { translateY },
      { rotateZ: `${rotateZ}deg` }, // …pivot the row about that anchor (transformOrigin: left center)…
      { rotateX: `${rotateX}deg` }, // …optional drum recede about the row's own baseline…
      { scale }, //                  …shrink toward the anchor so the left edge stays ON the arc
    ],
  };
}
