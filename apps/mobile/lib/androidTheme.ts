import { Platform } from 'react-native';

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
