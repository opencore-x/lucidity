import * as React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { AuthError } from '@/components/native/AuthForm';
import { AUTH_CONTROL_HEIGHT } from '@/components/native/authTokens';

import { useSocialSignIn } from '@/hooks/useSocialSignIn';
import { SOCIAL_PROVIDER_NAMES } from '@/lib/auth/socialSignIn';
import { FONTS } from '@/lib/fonts';

/**
 * The three marks, sized by MEASURED INK rather than by a shared frame.
 *
 * iOS hands all three an 18pt box and lets the artwork sit inside it however it likes, which is
 * fine there because an SF Symbol carries its own optical padding. Here the Apple mark is a
 * viewBox-filling path (`components/native/AppleMark.tsx`), the Clerk Google asset is 112x112
 * with the G running edge to edge (measured), and `github-mark.png` is 120x120 with 96px of ink
 * in it — so one box gives three different glyph heights, the Octocat a fifth smaller than its
 * neighbours. Same lesson as `GitHubMark.tsx`: tune against the ink, not the file.
 *
 * Target is 16pt of ink each. Two of them fill their box, so 16; the Octocat is 0.8 of its file,
 * so 20.
 */
const MARK_INK = 16;
const GITHUB_BOX = Math.round(MARK_INK / 0.8);

/** White on a fixed-dark screen. The light mark is not reachable here: the landing is a
 *  photograph on black and does not follow the app's light toggle. */
const GITHUB_MARK = require('@/assets/images/github-mark-white.png');

/**
 * The full-colour Google G, straight off Clerk's CDN.
 *
 * The iOS file has to route this through `expo-asset` because `@expo/ui`'s `Image` takes a local
 * file URI and nothing else, and renders null until it lands. A React Native `Image` takes the
 * URL, caches it itself, and skips both the hook and the empty frame.
 */
const GOOGLE_MARK = { uri: 'https://img.clerk.com/static/google.png?width=160' };

/**
 * One provider button: an equal share of the row, its logo centred.
 *
 * There is no glass on Android, and the honest substitute over artwork is not a tonal surface —
 * an opaque Material container here would sit on the bloom as three grey slabs. A translucent
 * white fill with a hairline edge is what the platform does over an image, keeps the aurora
 * readable through it, and still reads as a control.
 */
function SocialButton({
  label,
  busy,
  loading,
  onPress,
  children,
}: {
  label: string;
  busy: boolean;
  loading: boolean;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityState={{ disabled: busy, busy: loading }}
      accessibilityRole="button"
      accessibilityLabel={label}
      // Masked to the capsule. An unbounded ripple on a pill spills into a square. A touch
      // stronger than `AUTH_RIPPLE.onDark`, which is tuned for a ripple over nothing: this one
      // has to read on top of the button's own translucent white fill.
      android_ripple={{ color: 'rgba(255,255,255,0.16)' }}
      style={[styles.button, busy && !loading && styles.inactive]}>
      {children}
    </Pressable>
  );
}

/** Android uses the same guarded sign-in flow as the native iOS provider row. */
export function SocialConnections() {
  const { activeProvider, error, signIn } = useSocialSignIn();
  const busy = activeProvider !== null;

  return (
    <View style={styles.stack}>
      <View style={styles.row}>
        <SocialButton
          label="Continue with Apple"
          busy={busy}
          loading={activeProvider === 'oauth_apple'}
          onPress={() => {
            void signIn('oauth_apple');
          }}>
          <SfIcon name="apple.logo" size={MARK_INK} color="#FFFFFF" />
        </SocialButton>
        <SocialButton
          label="Continue with Google"
          busy={busy}
          loading={activeProvider === 'oauth_google'}
          onPress={() => {
            void signIn('oauth_google');
          }}>
          <Image source={GOOGLE_MARK} style={styles.googleMark} resizeMode="contain" />
        </SocialButton>
        <SocialButton
          label="Continue with GitHub"
          busy={busy}
          loading={activeProvider === 'oauth_github'}
          onPress={() => {
            void signIn('oauth_github');
          }}>
          <Image source={GITHUB_MARK} style={styles.githubMark} resizeMode="contain" />
        </SocialButton>
      </View>
      {activeProvider ? (
        <Text style={styles.status} accessibilityLiveRegion="polite">
          {`Connecting to ${SOCIAL_PROVIDER_NAMES[activeProvider]}…`}
        </Text>
      ) : null}
      <AuthError message={error} />
    </View>
  );
}

const styles = StyleSheet.create({
  // Status and errors take space only while there is something to report.
  stack: { gap: 8 },
  status: { fontFamily: FONTS.regular, fontSize: 13, color: '#A1A1AA', textAlign: 'center' },
  row: { flexDirection: 'row', gap: 10 },
  button: {
    // Equal thirds, the same thing the iOS file gets by putting `frame({ maxWidth: Infinity })`
    // on each button's LABEL and letting SwiftUI propagate the demand up to the button.
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    height: AUTH_CONTROL_HEIGHT,
    borderRadius: AUTH_CONTROL_HEIGHT / 2,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.20)',
    overflow: 'hidden',
  },
  inactive: { opacity: 0.5 },
  googleMark: { width: MARK_INK, height: MARK_INK },
  githubMark: { width: GITHUB_BOX, height: GITHUB_BOX },
});
