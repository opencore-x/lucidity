import { Platform } from 'react-native';

import { FONTS, NATIVE_FONTS } from './fonts';

/** iOS finds a header font by its PostScript name. Android only knows the name expo-font
 *  registered it under, and draws the system font for anything else. */
export const HEADER_FONT = Platform.OS === 'ios' ? NATIVE_FONTS.bold : FONTS.bold;

const isIOS26 = Platform.OS === 'ios' && parseInt(Platform.Version as string, 10) >= 26;

export const LARGE_TITLE_SCREEN_OPTIONS = {
  headerLargeTitle: true,
  headerBackButtonDisplayMode: 'minimal' as const,
  headerLargeTitleStyle: { fontFamily: HEADER_FONT, fontSize: 38 },
  headerTitleStyle: { fontFamily: HEADER_FONT, fontSize: 19 },
  headerShadowVisible: false,
  headerLargeTitleShadowVisible: false,
  headerTransparent: Platform.OS === 'ios',
  headerBlurEffect: isIOS26 ? undefined : ('regular' as const),
} as const;

/**
 * Breathing room between the large title and the first card of a `List`.
 *
 * iOS leaves about 4pt, which is right when the title sits directly on a plain table. Our
 * screens are `insetGrouped`, so the first thing under the title is a rounded card with its
 * own edge — at 4pt the card crowds the title's baseline. Apply it to the FIRST `Section`
 * with `listSectionMargins({ length, edges: 'top' })`, which `underTitle()` in
 * `components/native/ListScreen` does. Never as `padding` on the List: that resizes the
 * list, leaves a band of bare screen behind the title, and the title stops collapsing.
 */
export const LARGE_TITLE_CONTENT_GAP = 10;
