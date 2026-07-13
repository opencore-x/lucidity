import { useWindowDimensions } from 'react-native';

/**
 * iPad adaptation groundwork (M9 #299).
 *
 * Before this the app had no responsive layer at all — every screen was a single full-bleed
 * column pinned to `frame maxWidth Infinity`, so on a wide iPad everything stretched to ~1366pt.
 * These are the shared primitives the per-screen layout work builds on: one signal for "is the
 * canvas wide enough to adapt" and one reading-measure cap for text/list columns.
 */

/**
 * Below this width we treat the canvas as a phone and keep the existing single-column layout.
 *
 * Keyed on live width, not `Platform.isPad`, on purpose: an iPad in a narrow Split View or Stage
 * Manager tile is running at a compact horizontal size class and should fall back to the phone
 * layout — width captures that, `isPad` doesn't. iPhone stays portrait-locked, so it never crosses
 * this threshold (744 is iPad mini portrait, comfortably above any iPhone portrait width).
 */
export const LARGE_SCREEN_MIN_WIDTH = 700;

/**
 * Cap for text and list columns on a wide canvas — a comfortable reading measure so prose, chat
 * replies, and grouped rows don't run the full width of a 12.9" iPad. Consumed RN-side by
 * {@link import('@/components/native/ReadableColumn').ReadableColumn} and inside `@expo/ui` Host
 * trees via `frame({ maxWidth: READABLE_CONTENT_WIDTH })` on a centered full-width parent.
 */
export const READABLE_CONTENT_WIDTH = 640;

/**
 * True when there's a wide (regular-width) canvas worth adapting the layout for. Recomputes on
 * rotation and on live Split View / Stage Manager resizing, so a layout gated on it flips back to
 * the phone shape the moment the window narrows.
 */
export function useIsLargeScreen(): boolean {
  const { width } = useWindowDimensions();
  return width >= LARGE_SCREEN_MIN_WIDTH;
}
