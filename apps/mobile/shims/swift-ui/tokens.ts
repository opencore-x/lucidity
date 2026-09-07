import { COLORS } from '@/lib/theme';
import { FONTS, NATIVE_FONTS } from '@/lib/fonts';
import { ANDROID_ACCENT } from '@/lib/androidTheme';

/**
 * Surfaces for the Android fallback rendering of SwiftUI containers.
 *
 * These are Material tonal steps rather than the app's own palette, because the shapes they
 * paint are Material shapes: a grouped `List` becomes a tonal card, a `Section` header becomes
 * a Material list subheader. The app's `COLORS` still supplies the page background and the
 * text, so a shimmed screen sits on the same ground as a hand-written Android screen.
 */
export type Surface = {
  background: string;
  foreground: string;
  muted: string;
  /** Material `surfaceContainer` — the grouped list card. */
  card: string;
  /** Material `surfaceContainerHigh` — a card sitting on a card. */
  cardRaised: string;
  outline: string;
  separator: string;
  accent: string;
};

export const SURFACES: Record<'dark' | 'light', Surface> = {
  dark: {
    background: COLORS.dark.background,
    foreground: COLORS.dark.foreground,
    muted: COLORS.dark.mutedForeground,
    /** Material `surfaceContainer` — the grouped list card. */
    card: '#211F26',
    /** Material `surfaceContainerHigh` — a card sitting on a card. */
    cardRaised: '#2B2930',
    outline: '#49454F',
    separator: '#38343E',
    accent: ANDROID_ACCENT.dark,
  },
  light: {
    background: COLORS.light.background,
    foreground: COLORS.light.foreground,
    muted: COLORS.light.mutedForeground,
    card: '#F7F2FA',
    cardRaised: '#FFFFFF',
    outline: '#CAC4D0',
    separator: '#E3DEE7',
    accent: ANDROID_ACCENT.light,
  },
};

/**
 * The `font` modifier carries a PostScript name, because Core Text is what resolves it on
 * iOS. React Native's `fontFamily` wants expo-font's registration key instead, and the two
 * differ for every weight we ship (`DMSans-Medium` against `DMSans_500Medium`). Same weights
 * in the same order in both objects, so pairing them is enough.
 */
export const PS_TO_RN_FAMILY: Record<string, string> = Object.fromEntries(
  (Object.keys(NATIVE_FONTS) as (keyof typeof NATIVE_FONTS)[]).map((k) => [
    NATIVE_FONTS[k],
    FONTS[k],
  ])
);

/** SwiftUI text styles in points, from Apple's default (non-scaled) Dynamic Type table. */
export const TEXT_STYLE_SIZE: Record<string, number> = {
  largeTitle: 34,
  title: 28,
  title2: 22,
  title3: 20,
  headline: 17,
  subheadline: 15,
  body: 17,
  callout: 16,
  footnote: 13,
  caption: 12,
  caption2: 11,
};

export const WEIGHT: Record<string, '100' | '200' | '300' | '400' | '500' | '600' | '700' | '800' | '900'> = {
  ultraLight: '100',
  thin: '200',
  light: '300',
  regular: '400',
  medium: '500',
  semibold: '600',
  bold: '700',
  heavy: '800',
  black: '900',
};
