import * as React from 'react';
import { StyleSheet, Text, View } from 'react-native';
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
import { BrandSignature } from '@/components/brand-signature';
import { LegalNotice } from '@/components/legal-notice';
import { isSocialSignInPending, useSocialSignInState } from '@/hooks/useSocialSignIn';

const MUTED_GRAY = '#A1A1AA';
/** The one colour decision on this screen. See AuroraBackdrop for the alternatives. */
const PALETTE: AuroraPalette = 'violet';

/**
 * The signed-out landing uses the launch screen's mark and the original wordmark.
 * Chalk artwork stays legible over this fixed-dark backdrop without blend effects.
 * Every actual form lives in `AuthSheet`, over the top.
 */
export function AuthLanding({ initialStep }: { initialStep?: AuthStep }) {
  // Development only, and compiled out otherwise: lets `scripts/dev-signin.sh` sign a
  // simulator or emulator in over a deep link, instead of driving this form through adb.
  useDevTicketSignIn();
  const insets = useSafeAreaInsets();
  const largeScreen = useIsLargeScreen();
  const { activeProvider } = useSocialSignInState();
  const socialBusy = activeProvider !== null;
  const open = useAuthSheetStore((s) => s.open);

  // Arriving from an invitation opens the sheet on the step the invite decided.
  React.useEffect(() => {
    if (initialStep) open(initialStep);
  }, [initialStep, open]);

  const openSignIn = React.useCallback(() => {
    if (!isSocialSignInPending()) open('sign-in');
  }, [open]);
  const openSignUp = React.useCallback(() => {
    if (!isSocialSignInPending()) open('sign-up');
  }, [open]);

  return (
    <View style={styles.root}>
      <AuroraBackdrop palette={PALETTE} />

      <View style={[styles.content, { paddingTop: insets.top, paddingBottom: insets.bottom + 16 }]}>
        <View style={styles.hero}>
          <BrandSignature />
          <Text style={styles.tagline}>Your tasks, projects, and ideas. One place.</Text>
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
            <PrimaryButton label="Continue with email" disabled={socialBusy} onPress={openSignIn} />
            <AuthLink
              label="New here? Create an account"
              disabled={socialBusy}
              onPress={openSignUp}
              muted
            />
          </VStack>
        </Host>
        <LegalNotice />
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
  tagline: {
    marginTop: 16,
    color: MUTED_GRAY,
    fontFamily: FONTS.regular,
    fontSize: 16,
    textAlign: 'center',
  },
  actions: { width: '100%' },
  sheetHost: { position: 'absolute' },
});
