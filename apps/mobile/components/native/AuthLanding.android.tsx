import * as React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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
/** The gutter the tagline and the action stack sit inside. On iOS this is one `paddingHorizontal`
 *  on a wrapper; here it is per-child, for the reason the component comment gives. */
const GUTTER = 24;

// The launch screen's own image (app.config.ts, `expo-splash-screen`). Reusing it means the
// splash doesn't cut to a different picture — it settles into this one.
const HERO = require('@/assets/images/splash.png');

/**
 * Android twin of the signed-out landing: the glass mark from the launch screen over a coloured
 * bloom, the wordmark, and the ways in. Every actual form lives in `AuthSheet`, over the top.
 *
 * Fixed dark, same as iOS, and for the same reason: the app is dark by default and the artwork is
 * a photograph on black, so there is no light-mode version of this screen.
 *
 * WHY THIS TREE IS FLAT, which is the whole reason the file exists rather than being left to the
 * shim. The mark is a React Native `Image` carrying `mixBlendMode: 'screen'`, because the PNG's
 * background is opaque black (verified: `splash.png` is 736x736, colour type 2, no alpha channel)
 * and would otherwise punch a square hole in the bloom. On iOS that blend composites against
 * everything beneath it in the layer tree, so the mark can sit as deep in the layout as it likes.
 *
 * Android scopes it to ONE view group. `ReactViewGroup.draw` saves an isolated layer only when a
 * DIRECT child carries a blend mode (`BlendModeHelper.needsIsolatedLayer` is
 * `view.children.any { ... }`, children, not descendants), and `drawChild` then composites that
 * child against whatever has been drawn into that group's layer so far. The iOS layout nests the
 * mark two groups below the backdrop, so on Android its backdrop is the empty hero container:
 * SCREEN against a transparent destination returns the source unchanged, and the mark lands as a
 * 240pt black square on the brightest part of the bloom. That is what the shim renders today.
 *
 * So the backdrop and the mark are siblings, in that order, and the hero block is centred by a
 * pair of flexible gaps instead of by a wrapper. Nothing else may come between them — adding a
 * `<View>` around the hero to tidy the layout would put the black square straight back, silently.
 *
 * There is no horizontal padding on the root either, so `AuroraBackdrop`'s `absoluteFill` is a
 * real full bleed rather than an inset one; the gutter is carried by the two children that want
 * it. One residual limit, worth knowing before reading a screenshot: `mixBlendMode` is Android 10
 * (API 29) and up, and below that `BlendModeHelper.parseMixBlendMode` returns null and the square
 * comes back. The alternative, if a device ever proves this wrong, is to draw the mark inside
 * `AuroraBackdrop`'s own Skia canvas with `blendMode="screen"`, where the compositing is Skia's
 * and not the view system's.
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

      {/* Both gaps grow, so the hero block sits centred in whatever is left above the actions —
          the job `hero: { flex: 1, justifyContent: 'center' }` does on iOS. The top one also
          holds the status bar clear: Android 15 forces edge-to-edge and stops resizing the
          window for the system bars, so a screen that ignores the inset draws under the clock. */}
      <View style={[styles.gap, { minHeight: insets.top }]} />

      <Image source={HERO} style={styles.mark} />
      <Text style={styles.wordmark}>Lucidity</Text>
      <Text style={styles.tagline}>Your personal assistant, on your own hardware.</Text>

      <View style={styles.gap} />

      <View
        style={[
          styles.actions,
          largeScreen ? { maxWidth: READABLE_CONTENT_WIDTH } : null,
          { paddingBottom: insets.bottom + 16 },
        ]}>
        <SocialConnections />
        <PrimaryButton label="Continue with email" onPress={openSignIn} />
        <AuthLink label="New here? Create an account" onPress={openSignUp} muted />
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
  mark: { width: HERO_SIZE, height: HERO_SIZE, mixBlendMode: 'screen' },
  wordmark: {
    marginTop: 12,
    color: '#FFFFFF',
    fontFamily: FONTS.bold,
    fontSize: 34,
  },
  tagline: {
    marginTop: 6,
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
