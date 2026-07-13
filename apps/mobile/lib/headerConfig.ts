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
