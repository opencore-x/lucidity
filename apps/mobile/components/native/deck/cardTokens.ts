/**
 * Colours and geometry shared by the Deck card surface on both platforms.
 *
 * These live in their own module rather than in `CardShell.tsx` because
 * `CardShell.android.tsx` cannot import from `./CardShell`: Metro resolves the platform
 * extension first, so that specifier resolves back to the Android file itself and the
 * module recurses until the stack blows. A neutral module has no twin and is safe for
 * either side to import.
 *
 * The card is charcoal in both colour schemes on purpose. It is the one loud object on the
 * Dashboard, a statement board rather than another grouped-list surface, and keeping it fixed
 * means no card has to be scheme-aware: content is always light-on-dark. That is also what
 * makes a card portable to a WidgetKit timeline entry later, where the host background is not
 * ours to choose.
 */
export const CARD_BG = '#1C1C1E';
export const CARD_RADIUS = 28;
/** Primary/secondary/tertiary text on the charcoal. */
export const CARD_FG = '#FFFFFF';
export const CARD_FG_MUTED = 'rgba(255,255,255,0.62)';
export const CARD_FG_FAINT = 'rgba(255,255,255,0.38)';
export const CARD_PADDING = 24;
// Leave the native page dots their own space below the action.
export const CARD_BOTTOM_PADDING = 44;
export const CARD_TEXT_SIZE = 34;
export const CARD_TEXT_LINES = 8;
export const CARD_TEXT_MIN_SCALE = 0.75;
export const CARD_SYMBOL_SIZE = 29;
// Text-presentation glyphs flow and scale with the sentence on both platforms.
// A nonbreaking space keeps each decorative symbol beside the words it introduces.
export const CARD_SYMBOLS = {
  sun: { text: '\u2600\uFE0E\u00A0', color: '#C9BAF3' },
  clock: { text: '\u25F7\u00A0', color: '#E9C27A' },
  check: { text: '\u2713\u00A0', color: '#C9BAF3' },
} as const;

export interface CardAction {
  label: string;
  onPress: () => void;
  pending?: boolean;
}
