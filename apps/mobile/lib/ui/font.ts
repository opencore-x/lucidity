import { font as baseFont } from '@expo/ui/swift-ui/modifiers';

import { NATIVE_FONTS } from '../fonts';

type FontParams = Parameters<typeof baseFont>[0];
type FontWeight = NonNullable<FontParams['weight']>;

// Native `Font.custom` resolves each DM Sans weight by its own PostScript name
// (it won't synthesize weights reliably), so the weight is baked into the family.
// Weights we don't ship a file for fall back to the nearest one we do.
const WEIGHT_TO_FAMILY: Record<FontWeight, string> = {
  ultraLight: NATIVE_FONTS.regular,
  thin: NATIVE_FONTS.regular,
  light: NATIVE_FONTS.regular,
  regular: NATIVE_FONTS.regular,
  medium: NATIVE_FONTS.medium,
  semibold: NATIVE_FONTS.semibold,
  bold: NATIVE_FONTS.bold,
  heavy: NATIVE_FONTS.extrabold,
  black: NATIVE_FONTS.extrabold,
};

/**
 * Drop-in replacement for `@expo/ui/swift-ui/modifiers`' `font` modifier that
 * renders the app's brand font (DM Sans) on native SwiftUI text instead of the
 * system font. The requested `weight` is resolved to the matching DM Sans
 * family and the SwiftUI weight is dropped (the font file already carries it).
 *
 * Callers that pass an explicit `family`, or a non-default `design` such as
 * `monospaced` (code), opt out and pass straight through to the native modifier.
 */
export function font(params: FontParams = {}) {
  const { family, design, weight, ...rest } = params;
  if (family != null || (design != null && design !== 'default')) {
    return baseFont(params);
  }
  return baseFont({ ...rest, family: WEIGHT_TO_FAMILY[weight ?? 'regular'] });
}
