import { useSSO, type StartSSOFlowParams } from '@clerk/clerk-expo';
import { ssoRedirectUrl } from '@/lib/auth/redirect';
import * as WebBrowser from 'expo-web-browser';
import * as React from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { AUTH_CONTROL_HEIGHT } from '@/components/native/authTokens';

WebBrowser.maybeCompleteAuthSession();

type SocialConnectionStrategy = Extract<
  StartSSOFlowParams['strategy'],
  'oauth_google' | 'oauth_github' | 'oauth_apple'
>;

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
  onPress,
  children,
}: {
  label: string;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      // Masked to the capsule. An unbounded ripple on a pill spills into a square. A touch
      // stronger than `AUTH_RIPPLE.onDark`, which is tuned for a ripple over nothing: this one
      // has to read on top of the button's own translucent white fill.
      android_ripple={{ color: 'rgba(255,255,255,0.16)' }}
      style={styles.button}>
      {children}
    </Pressable>
  );
}

/**
 * Android twin of the OAuth provider row (Apple / Google / GitHub).
 *
 * The Clerk SSO flow is copied across unchanged, including the redirect URL, which
 * `lib/auth/redirect.ts` already answers differently on Android: a bare `lucidity://` with no
 * path is frequently refused as an intent URI, so the Custom Tab closes with `type: 'dismiss'`
 * and it looks as though the provider rejected you.
 *
 * The Apple mark is the genuine one, via `apple.logo` through the SF Symbol map, which resolves
 * it to `AppleMark`. It must stay that way: the map's default for the name would be lucide's
 * `Apple`, which is a piece of FRUIT, and Apple require their own mark on a Sign in with Apple
 * button.
 */
export function SocialConnections() {
  useWarmUpBrowser();
  const { startSSOFlow } = useSSO();

  function onSocialLoginPress(strategy: SocialConnectionStrategy) {
    return async () => {
      try {
        const { createdSessionId, setActive } = await startSSOFlow({
          strategy,
          redirectUrl: ssoRedirectUrl(),
        });

        if (createdSessionId && setActive) {
          setActive({ session: createdSessionId });
          return;
        }
        // TODO: Handle other statuses (missing requirements such as MFA).
      } catch (err) {
        // See https://go.clerk.com/mRUDrIe for more info on error handling
        console.error(JSON.stringify(err, null, 2));
      }
    };
  }

  return (
    <View style={styles.row}>
      <SocialButton label="Continue with Apple" onPress={onSocialLoginPress('oauth_apple')}>
        <SfIcon name="apple.logo" size={MARK_INK} color="#FFFFFF" />
      </SocialButton>
      <SocialButton label="Continue with Google" onPress={onSocialLoginPress('oauth_google')}>
        <Image source={GOOGLE_MARK} style={styles.googleMark} resizeMode="contain" />
      </SocialButton>
      <SocialButton label="Continue with GitHub" onPress={onSocialLoginPress('oauth_github')}>
        <Image source={GITHUB_MARK} style={styles.githubMark} resizeMode="contain" />
      </SocialButton>
    </View>
  );
}

function useWarmUpBrowser() {
  React.useEffect(() => {
    // Preloads the Custom Tab so the provider page is not a cold start. Android is the platform
    // this was written for, so it runs unconditionally; the iOS file's `Platform.OS === 'web'`
    // guard has nothing to exclude here.
    void WebBrowser.warmUpAsync();
    return () => {
      void WebBrowser.coolDownAsync();
    };
  }, []);
}

const styles = StyleSheet.create({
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
  googleMark: { width: MARK_INK, height: MARK_INK },
  githubMark: { width: GITHUB_BOX, height: GITHUB_BOX },
});
