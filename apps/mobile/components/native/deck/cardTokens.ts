/**
 * Colours and geometry shared by the Deck card surface on both platforms.
 *
 * These live in their own module rather than in `CardShell.tsx` because
 * `CardShell.android.tsx` cannot import from `./CardShell`: Metro resolves the platform
 * extension first, so that specifier resolves back to the Android file itself and the
 * module recurses until the stack blows. A neutral module has no twin and is safe for
 * either side to import.
 *
 * Deck cards and shortcut tiles share a surface palette for each app appearance.
 */
import type { CardSymbol } from '@lucidity/shared';

export const CARD_COLORS = {
  light: {
    background: '#F2F2F4',
    groupedBackground: '#FFFFFF',
    raised: '#FFFFFF',
    track: '#E5E5E9',
    foreground: '#1C1C1E',
    muted: 'rgba(28,28,30,0.68)',
    faint: 'rgba(28,28,30,0.56)',
    dot: 'rgba(28,28,30,0.25)',
    dotActive: 'rgba(28,28,30,0.9)',
    ripple: '#0000001A',
    purple: '#7053A1',
    gold: '#916415',
    pink: '#A6496D',
    success: '#236A40',
    successSurface: '#E0F0E5',
  },
  dark: {
    background: '#1C1C1E',
    groupedBackground: '#1C1C1E',
    raised: '#303032',
    track: '#343436',
    foreground: '#FFFFFF',
    muted: 'rgba(255,255,255,0.62)',
    faint: 'rgba(255,255,255,0.38)',
    dot: 'rgba(255,255,255,0.3)',
    dotActive: 'rgba(255,255,255,0.9)',
    ripple: '#FFFFFF1A',
    purple: '#C9BAF3',
    gold: '#E9C27A',
    pink: '#E9B3C8',
    success: '#8BDDAB',
    successSurface: '#203A2A',
  },
} as const;
export const CARD_RADIUS = 28;
export const CARD_PADDING = 24;
// Pagination lives below the card; actions use the same inset as its other edges.
export const CARD_BOTTOM_PADDING = CARD_PADDING;
export const CARD_TEXT_SIZE = 34;
export const CARD_TEXT_LINES = 8;
export const CARD_TEXT_MIN_SCALE = 0.75;
export const CARD_SYMBOL_SIZE = 29;
// Text-presentation glyphs flow and scale with the sentence on both platforms.
// A nonbreaking space keeps each decorative symbol beside the words it introduces.
export const CARD_SYMBOLS = {
  sun: { text: '\u2600\uFE0E\u00A0', color: 'purple' },
  clock: { text: '\u25F7\u00A0', color: 'gold' },
  check: { text: '\u2713\u00A0', color: 'purple' },
  sparkles: { text: '\u2726\u00A0', color: 'purple' },
  arrow: { text: '\u2197\u00A0', color: 'purple' },
  flag: { text: '\u2691\u00A0', color: 'gold' },
  heart: { text: '\u2661\u00A0', color: 'pink' },
  bolt: { text: '\u26A1\uFE0E\u00A0', color: 'gold' },
} as const satisfies Record<CardSymbol, { text: string; color: 'purple' | 'gold' | 'pink' }>;

export interface CardAction {
  label: string;
  onPress: () => void;
  pending?: boolean;
  /** Show progress while keeping an existing destination available during a refresh. */
  busy?: boolean;
  pendingLabel?: string;
}
