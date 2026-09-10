import { interpolate } from 'react-native-reanimated';

/**
 * The tab bar's shared vocabulary: material, motion, and the sizes that describe a control rather
 * than a layout. Ported from SchroederNathan/linear-tab-bar (GH #96).
 *
 * Everything here is AXIS-FREE, and that is the rule that keeps this file honest. The bottom bar
 * and the wide-screen rail are two different layouts of the same design, so anything that would
 * make a reader ask "along which axis?" belongs in `barGeometry` or `railGeometry` instead. What
 * stays is what both draw with: the glass palette, the springs, the icon and pill sizes, and the
 * deformation.
 *
 * Numbers here are interdependent — the squeeze curve in particular reads as broken if its four
 * points move — so treat them as a set.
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

export const MENU_BORDER_RADIUS = 38;
export const MENU_ITEM_HEIGHT = 48;

export const CIRCLE_SIZE = PILL_HEIGHT - 8;

/** The small chevron the trigger wears beside a destination icon when it stands in for a menu-only
 *  route — smaller than a tab glyph so the icon leads and the chevron reads as a "this expands"
 *  hint (Linear does the same on its dropdown tab). */
export const TRIGGER_CHEVRON_SIZE = 16;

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
