import * as React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Host, VStack } from '@expo/ui/swift-ui';
import { frame } from '@/lib/ui/modifiers';
import { FONTS } from '@/lib/fonts';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import { AuroraBackdrop, type AuroraPalette } from '@/components/native/AuroraBackdrop';
import { SocialConnections } from '@/components/social-connections';
import { PrimaryButton, AuthLink } from '@/components/native/AuthForm';
import { AuthSheet } from '@/components/native/AuthSheet';
import { useAuthSheetStore, type AuthStep } from '@/stores/authSheetStore';
import { useDevTicketSignIn } from '@/lib/auth/devTicketSignIn';

const MUTED_GRAY = '#A1A1AA';
const HERO_SIZE = 240;
/** The one colour decision on this screen. See AuroraBackdrop for the alternatives. */
const PALETTE: AuroraPalette = 'violet';

// The launch screen's own image (app.config.ts, `expo-splash-screen`). Reusing it means the
// splash doesn't cut to a different picture — it settles into this one.
const HERO = require('@/assets/images/splash.png');

/**
 * The signed-out landing: the glass mark from the launch screen over a coloured bloom,
 * the wordmark, and the ways in. Every actual form lives in `AuthSheet`, over the top.
 *
 * What it replaces: signing out dropped you straight onto a grey grouped-list form
 * titled "Sign in", which is the one screen a new person sees first and said nothing
 * about what they were signing in to.
 *
 * Fixed dark, not theme-aware. The app is dark by default (`useColorScheme`) and the
 * artwork is a photograph on black — there is no light-mode version of it.
 *
 * The mark is a React Native `Image` rather than a SwiftUI one so it can carry
 * `mixBlendMode: 'screen'`. The PNG's background is opaque black, which would
 * otherwise punch a square hole in the bloom behind it; screened, the black drops out
 * and only the glass and its rim light survive. @expo/ui exposes no blend modifier,
 * so this has to happen on the RN side. A mark exported on transparency would not
 * need the trick, and the blend does no harm to one.
 */
export function AuthLanding({ initialStep }: { initialStep?: AuthStep }) {
  // Development only, and compiled out otherwise: lets `scripts/dev-signin.sh` sign a
  // simulator or emulator in over a deep link, instead of driving this form through adb.
  useDevTicketSignIn();
  const insets = useSafeAreaInsets();
  const largeScreen = useIsLargeScreen();
  const open = useAuthSheetStore((s) => s.open);

  // Arriving from an invitation opens the sheet on the step the invite decided.
  React.useEffect(() => {
    if (initialStep) open(initialStep);
  }, [initialStep, open]);

  const openSignIn = React.useCallback(() => open('sign-in'), [open]);
  const openSignUp = React.useCallback(() => open('sign-up'), [open]);

  return (
    <View style={styles.root}>
      <AuroraBackdrop palette={PALETTE} />

      <View
        style={[
          styles.content,
          { paddingTop: insets.top, paddingBottom: insets.bottom + 16 },
        ]}>
        <View style={styles.hero}>
          <Image source={HERO} style={styles.mark} />
          <Text style={styles.wordmark}>Lucidity</Text>
          <Text style={styles.tagline}>Your personal assistant, on your own hardware.</Text>
        </View>

        {/* Vertical-only match: a plain `matchContents` sizes both axes, which collapses
            the buttons' `maxWidth: Infinity` to the width of their labels. */}
        <Host
          matchContents={{ vertical: true }}
          colorScheme="dark"
          style={[
            styles.actions,
            largeScreen ? { maxWidth: READABLE_CONTENT_WIDTH, alignSelf: 'center' } : null,
          ]}>
          <VStack spacing={12} modifiers={[frame({ maxWidth: Infinity })]}>
            <SocialConnections />
            <PrimaryButton label="Continue with email" onPress={openSignIn} />
            <AuthLink label="New here? Create an account" onPress={openSignUp} muted />
          </VStack>
        </Host>
      </View>

      {/* The sheet gets its own zero-size host, the same way the global task and project
          sheets do, so nothing it presents has to fit into this screen's layout. */}
      <Host style={styles.sheetHost} pointerEvents="none" colorScheme="dark">
        <AuthSheet />
      </Host>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000000' },
  content: { flex: 1, paddingHorizontal: 24 },
  hero: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  mark: { width: HERO_SIZE, height: HERO_SIZE, mixBlendMode: 'screen' },
  wordmark: {
    marginTop: 12,
    color: '#FFFFFF',
    fontFamily: FONTS.bold,
    fontSize: 34,
  },
  tagline: {
    marginTop: 6,
    color: MUTED_GRAY,
    fontFamily: FONTS.regular,
    fontSize: 16,
    textAlign: 'center',
  },
  actions: { width: '100%' },
  sheetHost: { position: 'absolute' },
});
