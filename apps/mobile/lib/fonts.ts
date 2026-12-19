import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  Inter_800ExtraBold,
} from '@expo-google-fonts/inter';

import {
  Montserrat_400Regular,
  Montserrat_500Medium,
  Montserrat_600SemiBold,
  Montserrat_700Bold,
  Montserrat_800ExtraBold,
} from '@expo-google-fonts/montserrat';

import {
  DMSans_400Regular,
  DMSans_500Medium,
  DMSans_600SemiBold,
  DMSans_700Bold,
  DMSans_800ExtraBold,
  DMSans_400Regular_Italic,
  DMSans_600SemiBold_Italic,
  DMSans_700Bold_Italic,
} from '@expo-google-fonts/dm-sans';

// Switch between 'inter', 'montserrat', 'dm-sans' to change the app font
const ACTIVE_FONT = 'dm-sans' as const;

// Each weight carries two names:
//   `name` — the key expo-font registers the asset under. Used to load the font
//     and to reference it from the React Native text layer (`fontFamily`), which
//     resolves through expo-font's own alias table.
//   `ps`   — the font's real PostScript name. Native code (the @expo/ui SwiftUI
//     `font` modifier, React Navigation's native header titles) resolves fonts
//     through Core Text, which only knows the PostScript name — the expo alias
//     does not exist at that layer.
const FONT_MAP = {
  inter: {
    regular: { name: 'Inter_400Regular', ps: 'Inter-Regular', asset: Inter_400Regular },
    medium: { name: 'Inter_500Medium', ps: 'Inter-Medium', asset: Inter_500Medium },
    semibold: { name: 'Inter_600SemiBold', ps: 'Inter-SemiBold', asset: Inter_600SemiBold },
    bold: { name: 'Inter_700Bold', ps: 'Inter-Bold', asset: Inter_700Bold },
    extrabold: { name: 'Inter_800ExtraBold', ps: 'Inter-ExtraBold', asset: Inter_800ExtraBold },
  },
  montserrat: {
    regular: { name: 'Montserrat_400Regular', ps: 'Montserrat-Regular', asset: Montserrat_400Regular },
    medium: { name: 'Montserrat_500Medium', ps: 'Montserrat-Medium', asset: Montserrat_500Medium },
    semibold: { name: 'Montserrat_600SemiBold', ps: 'Montserrat-SemiBold', asset: Montserrat_600SemiBold },
    bold: { name: 'Montserrat_700Bold', ps: 'Montserrat-Bold', asset: Montserrat_700Bold },
    extrabold: { name: 'Montserrat_800ExtraBold', ps: 'Montserrat-ExtraBold', asset: Montserrat_800ExtraBold },
  },
  'dm-sans': {
    regular: { name: 'DMSans_400Regular', ps: 'DMSans-Regular', asset: DMSans_400Regular },
    medium: { name: 'DMSans_500Medium', ps: 'DMSans-Medium', asset: DMSans_500Medium },
    semibold: { name: 'DMSans_600SemiBold', ps: 'DMSans-SemiBold', asset: DMSans_600SemiBold },
    bold: { name: 'DMSans_700Bold', ps: 'DMSans-Bold', asset: DMSans_700Bold },
    extrabold: { name: 'DMSans_800ExtraBold', ps: 'DMSans-ExtraBold', asset: DMSans_800ExtraBold },
  },
} as const;

const active = FONT_MAP[ACTIVE_FONT];

/** Font family names for the React Native text layer (`<Text fontFamily>`). */
export const FONTS = {
  regular: active.regular.name,
  medium: active.medium.name,
  semibold: active.semibold.name,
  bold: active.bold.name,
  extrabold: active.extrabold.name,
} as const;

/**
 * PostScript names for native references — the @expo/ui SwiftUI `font` modifier
 * and React Navigation header title styles. These resolve through Core Text,
 * which does not know expo-font's alias keys.
 */
export const NATIVE_FONTS = {
  regular: active.regular.ps,
  medium: active.medium.ps,
  semibold: active.semibold.ps,
  bold: active.bold.ps,
  extrabold: active.extrabold.ps,
} as const;

export const FONT_ASSETS = {
  [active.regular.name]: active.regular.asset,
  [active.medium.name]: active.medium.asset,
  [active.semibold.name]: active.semibold.asset,
  [active.bold.name]: active.bold.asset,
  [active.extrabold.name]: active.extrabold.asset,
};

// The UIKit Code transcript can use real italic faces for Markdown emphasis.
export const CODE_SELECTION_ITALIC_ASSETS = {
  DMSans_400Regular_Italic,
  DMSans_600SemiBold_Italic,
  DMSans_700Bold_Italic,
};

export const CODE_SELECTION_FONT_NAMES = {
  regular: NATIVE_FONTS.regular,
  semibold: NATIVE_FONTS.semibold,
  bold: NATIVE_FONTS.bold,
  regularItalic: 'DMSans-Italic',
  semiboldItalic: 'DMSans-SemiBoldItalic',
  boldItalic: 'DMSans-BoldItalic',
};
