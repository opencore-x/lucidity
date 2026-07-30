import { Platform } from 'react-native';

import { NATIVE_FONTS } from './fonts';

const isIOS26 = Platform.OS === 'ios' && parseInt(Platform.Version as string, 10) >= 26;

export const LARGE_TITLE_SCREEN_OPTIONS = {
  headerLargeTitle: true,
  headerBackButtonDisplayMode: 'minimal' as const,
  headerLargeTitleStyle: { fontFamily: NATIVE_FONTS.bold, fontSize: 38 },
  headerTitleStyle: { fontFamily: NATIVE_FONTS.bold, fontSize: 19 },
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
 * own edge — at 4pt the card crowds the title's baseline. This is applied as `padding` on
 * the List (the title is drawn by the nav bar, not by the list), so it spaces the content
 * without touching the title itself.
 */
export const LARGE_TITLE_CONTENT_GAP = 24;
