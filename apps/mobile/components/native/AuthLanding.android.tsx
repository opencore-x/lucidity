import * as React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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
/** Keep the backdrop full bleed while the tagline and actions have a horizontal gutter. */
const GUTTER = 24;

/**
 * Android uses the same transparent artwork as iOS, with native Android auth controls.
 * No blend mode is needed: the backdrop shows through the mark's transparent cut-outs.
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

      {/* Both gaps grow, so the hero block sits centred in whatever is left above the actions —
          the job `hero: { flex: 1, justifyContent: 'center' }` does on iOS. The top one also
          holds the status bar clear: Android 15 forces edge-to-edge and stops resizing the
          window for the system bars, so a screen that ignores the inset draws under the clock. */}
      <View style={[styles.gap, { minHeight: insets.top }]} />

      <BrandSignature />
      <Text style={styles.tagline}>Your tasks, projects, and ideas. One place.</Text>

      <View style={styles.gap} />

      <View
        style={[
          styles.actions,
          largeScreen ? { maxWidth: READABLE_CONTENT_WIDTH } : null,
          { paddingBottom: insets.bottom + 16 },
        ]}>
        <SocialConnections />
        <PrimaryButton label="Continue with email" disabled={socialBusy} onPress={openSignIn} />
        <AuthLink
          label="New here? Create an account"
          disabled={socialBusy}
          onPress={openSignUp}
          muted
        />
        <LegalNotice />
      </View>

      {/* Renders nothing in place — it portals to the `BottomSheetModalProvider` at the root, the
          same way the iOS sheet lives in a zero-size host so nothing it presents has to fit into
          this screen's layout. */}
      <AuthSheet />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000000', alignItems: 'center' },
  gap: { flexGrow: 1, flexBasis: 0 },
  tagline: {
    marginTop: 16,
    // Stretched, then padded. The root centres its children, so without this the text box is
    // only as wide as one unbroken line and the sentence wraps at a different word than it does
    // on iOS, where it has the whole screen minus the gutter to work with.
    alignSelf: 'stretch',
    paddingHorizontal: GUTTER,
    color: MUTED_GRAY,
    fontFamily: FONTS.regular,
    fontSize: 16,
    textAlign: 'center',
  },
  actions: { width: '100%', paddingHorizontal: GUTTER, gap: 12 },
});
