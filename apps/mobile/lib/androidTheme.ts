import { Platform } from 'react-native';

import { COLORS } from './theme';

/**
 * The Android palette, in one place.
 *
 * The seed is BLACK, so Material's tonal scheme comes out neutral: a greyscale app with no hue
 * anywhere. That is the decision for now, and it is a decision rather than a placeholder — the
 * logo is being redrawn, and picking a brand hue before the mark exists would only mean picking
 * it twice. When there is a mark, change `SEED` and the rest follows.
 *
 * The accent is the one colour that cannot simply be the seed. A control has to read as
 * interactive against the surface it sits on, and black on near-black is invisible, so on a dark
 * scheme the accent inverts to white and on a light one it is the seed itself. That is what a
 * Material tonal palette does with a neutral seed anyway; this is the short version of it,
 * without pulling in a full scheme generator for two values.
 */
export const SEED = '#000000';

export const ANDROID_ACCENT = {
  dark: '#FFFFFF',
  light: SEED,
} as const;

/**
 * For `Host`'s `seedColor`, which generates the Material palette on Android and is ignored on
 * iOS. Nothing passes it yet: no Jetpack Compose component is mounted anywhere in the app, so
 * for now `SEED` only drives our own tokens. It exists so that the day a Compose control does
 * appear, its palette comes from the same place as everything else rather than from Material
 * You picking a colour off the user's wallpaper.
 */
export const HOST_SEED = Platform.OS === 'android' ? SEED : undefined;


/**
 * The Material tonal ladder, in one place because twins need it too.
 *
 * `COLORS` in `lib/theme.ts` gives the page ground and the text and stops there: it has no
 * container steps, because iOS gets those from SwiftUI's grouped list styles for free. Android
 * has to name them, and both the shim and every hand-written twin land on the same shapes, so
 * they belong here rather than inside the shim. Two agents writing twins independently both
 * copied these hexes locally before this existed.
 *
 * The names are Material's own: `card` is `surfaceContainer` (the grouped list card),
 * `cardRaised` is `surfaceContainerHigh` (a card sitting on a card).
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
