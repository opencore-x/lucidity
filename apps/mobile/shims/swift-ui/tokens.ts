import { FONTS, NATIVE_FONTS } from '@/lib/fonts';

/**
 * Re-exported from `lib/androidTheme`, which is where twins can reach them too. The shim is not
 * the only thing that needs a tonal ladder, and it was the only thing that had one.
 */
export { SURFACES, type Surface } from '@/lib/androidTheme';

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
