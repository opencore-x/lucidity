import { Platform } from 'react-native';

import { FONTS, NATIVE_FONTS } from '../fonts';

/** Body font for the universal `@expo/ui` components, which are SwiftUI on iOS and Compose on
 *  Android. iOS finds it by its PostScript name, Android only by the name expo-font registered. */
export const UNIVERSAL_FONT = Platform.OS === 'ios' ? NATIVE_FONTS.regular : FONTS.regular;
