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
 * Cap for surfaces whose content is CODE rather than prose: the Code tab's chat and a worker's.
 *
 * A reading measure is the wrong ruler for them. 640 leaves a fenced block about 74 monospace
 * columns wide (subtract the transcript's 16pt sides and the code card's 12pt, divide by SF Mono's
 * 0.6em advance at 13pt), so an ordinary 100-column diff wraps and a terminal line that assumed 80
 * is already tight. Prose has nothing to gain past 640 and code has plenty, and these two screens
 * are mostly code, so they get their own number: 900 is about 108 columns, past every common
 * fixed-width convention, while still reading as a centered column rather than running edge to
 * edge on a 13" iPad.
 *
 * Everything else keeps {@link READABLE_CONTENT_WIDTH}. The Lucid chat tab is prose and does not
 * render through this surface.
 */
export const CODE_CONTENT_WIDTH = 900;

/**
 * True when there's a wide (regular-width) canvas worth adapting the layout for. Recomputes on
 * rotation and on live Split View / Stage Manager resizing, so a layout gated on it flips back to
 * the phone shape the moment the window narrows.
 */
export function useIsLargeScreen(): boolean {
  const { width } = useWindowDimensions();
  return width >= LARGE_SCREEN_MIN_WIDTH;
}
