import { useSSO, type StartSSOFlowParams } from '@clerk/clerk-expo';
import { Asset } from 'expo-asset';
import { ssoRedirectUrl } from '@/lib/auth/redirect';
import * as WebBrowser from 'expo-web-browser';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useLocalAssetUri } from '@/hooks/useLocalAssetUri';
import * as React from 'react';
import { Platform } from 'react-native';
import { HStack, VStack, Button, Image, Spacer } from '@expo/ui/swift-ui';
import { buttonStyle, controlSize, frame, resizable } from '@/lib/ui/modifiers';
import { AuthError } from '@/components/native/AuthForm';
import { useAuthSheetStore } from '@/stores/authSheetStore';
import { ssoFollowUp } from '@/lib/auth/signInOutcome';

WebBrowser.maybeCompleteAuthSession();

type SocialConnectionStrategy = Extract<
  StartSSOFlowParams['strategy'],
  'oauth_google' | 'oauth_github' | 'oauth_apple'
>;

// The native @expo/ui Image renders SF Symbols (tint to the foreground) or a LOCAL
// file URI (uiImage). So: Apple = the apple.logo symbol (auto white/black); GitHub =
// bundled black/white marks swapped by theme; Google = the full-colour logo downloaded
// once (Asset.fromURI → localUri, same as the Claude comment avatar in the task sheet).
const googleAsset = Asset.fromURI('https://img.clerk.com/static/google.png?width=160');
const githubLight = Asset.fromModule(require('@/assets/images/github-mark.png'));
const githubDark = Asset.fromModule(require('@/assets/images/github-mark-white.png'));

const LOGO = [resizable(), frame({ width: 18, height: 18 })];

function GoogleLogo() {
  const uri = useLocalAssetUri(googleAsset);
  return uri ? <Image uiImage={uri} modifiers={LOGO} /> : null;
}

function GithubLogo() {
  const { colorScheme } = useColorScheme();
  const uri = useLocalAssetUri(colorScheme === 'dark' ? githubDark : githubLight);
  return uri ? <Image uiImage={uri} modifiers={LOGO} /> : null;
}

/** A glass social button with its logo centered; stretches to an equal share of the row. */
function SocialButton({ onPress, children }: { onPress: () => void; children: React.ReactNode }) {
  return (
    <Button onPress={onPress} modifiers={[buttonStyle('glass'), controlSize('large')]}>
      {/* frame on the label (not the button) so glass buttons stretch to equal width */}
      <HStack modifiers={[frame({ maxWidth: Infinity })]}>
        <Spacer />
        {children}
        <Spacer />
      </HStack>
    </Button>
  );
}

/**
 * OAuth provider buttons (Apple / Google / GitHub) as a row of native glass buttons
 * with the real provider logos. The Clerk SSO flow is unchanged — only the rendering
 * is native @expo/ui. Must be rendered inside a `Host` (no Host of its own).
 *
 * The row used to be three buttons and nothing else, with a TODO where the other statuses
 * should have been: a provider that signed you in and then met an MFA requirement came back
 * with no session, hit the TODO, and left the landing exactly as it was. Every outcome is
 * accounted for now (`lib/auth/signInOutcome.ts`), which is why there is an error line under
 * the row and why the sheet can be raised from here.
 */
export function SocialConnections() {
  useWarmUpBrowser();
  const { startSSOFlow } = useSSO();
  const open = useAuthSheetStore((s) => s.open);
  const [error, setError] = React.useState<string | null>(null);

  function onSocialLoginPress(strategy: SocialConnectionStrategy) {
    return async () => {
      setError(null);
      try {
        const result = await startSSOFlow({ strategy, redirectUrl: ssoRedirectUrl() });
        const follow = ssoFollowUp(result);
        if (follow.kind === 'done') {
          // `ssoFollowUp` answers `done` only when both the session id and `setActive` are
          // there, so this is the branch where the optional call cannot be skipped.
          await result.setActive?.({ session: result.createdSessionId });
        } else if (follow.kind === 'second-factor') {
          // The browser did its half and Clerk wants a code. Same step the email path uses:
          // it reads the live sign-in resource, which `startSSOFlow` left mid-flow.
          open('second-factor');
        } else if (follow.kind === 'message') {
          setError(follow.message);
        }
        // `cancelled` says nothing on purpose — somebody closing the browser is not an error.
      } catch (err) {
        // See https://go.clerk.com/mRUDrIe for more info on error handling
        if (err instanceof Error) setError(err.message);
        else console.error(JSON.stringify(err, null, 2));
      }
    };
  }

  return (
    <VStack spacing={8} modifiers={[frame({ maxWidth: Infinity })]}>
      <HStack spacing={10} modifiers={[frame({ maxWidth: Infinity })]}>
        <SocialButton onPress={onSocialLoginPress('oauth_apple')}>
          <Image systemName="apple.logo" size={18} />
        </SocialButton>
        <SocialButton onPress={onSocialLoginPress('oauth_google')}>
          <GoogleLogo />
        </SocialButton>
        <SocialButton onPress={onSocialLoginPress('oauth_github')}>
          <GithubLogo />
        </SocialButton>
      </HStack>
      <AuthError message={error} />
    </VStack>
  );
}

function useWarmUpBrowser() {
  React.useEffect(() => {
    if (Platform.OS === 'web') return;
    // Preloads the browser (Android) to reduce authentication load time.
    void WebBrowser.warmUpAsync();
    return () => {
      void WebBrowser.coolDownAsync();
    };
  }, []);
}
