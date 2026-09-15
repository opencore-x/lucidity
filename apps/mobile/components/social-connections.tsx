import { Asset } from 'expo-asset';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useLocalAssetUri } from '@/hooks/useLocalAssetUri';
import * as React from 'react';
import { HStack, VStack, Button, Image, Spacer, Text } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  buttonStyle,
  controlSize,
  disabled,
  frame,
  font,
  foregroundStyle,
  resizable,
} from '@/lib/ui/modifiers';
import { AuthError } from '@/components/native/AuthForm';
import { useSocialSignIn } from '@/hooks/useSocialSignIn';
import { SOCIAL_PROVIDER_NAMES } from '@/lib/auth/socialSignIn';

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
function SocialButton({
  label,
  busy,
  onPress,
  children,
}: {
  label: string;
  busy: boolean;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <Button
      onPress={onPress}
      modifiers={[
        buttonStyle('glass'),
        controlSize('large'),
        disabled(busy),
        accessibilityLabel(label),
      ]}>
      {/* frame on the label (not the button) so glass buttons stretch to equal width */}
      <HStack modifiers={[frame({ maxWidth: Infinity })]}>
        <Spacer />
        {children}
        <Spacer />
      </HStack>
    </Button>
  );
}

/** Native provider buttons share the same session owner and busy state on both platforms. */
export function SocialConnections() {
  const { activeProvider, error, signIn } = useSocialSignIn();
  const busy = activeProvider !== null;

  return (
    <VStack spacing={8} modifiers={[frame({ maxWidth: Infinity })]}>
      <HStack spacing={10} modifiers={[frame({ maxWidth: Infinity })]}>
        <SocialButton
          label="Continue with Apple"
          busy={busy}
          onPress={() => {
            void signIn('oauth_apple');
          }}>
          <Image systemName="apple.logo" size={18} />
        </SocialButton>
        <SocialButton
          label="Continue with Google"
          busy={busy}
          onPress={() => {
            void signIn('oauth_google');
          }}>
          <GoogleLogo />
        </SocialButton>
        <SocialButton
          label="Continue with GitHub"
          busy={busy}
          onPress={() => {
            void signIn('oauth_github');
          }}>
          <GithubLogo />
        </SocialButton>
      </HStack>
      {activeProvider ? (
        <Text modifiers={[font({ size: 13 }), foregroundStyle('#A1A1AA')]}>
          {`Connecting to ${SOCIAL_PROVIDER_NAMES[activeProvider]}…`}
        </Text>
      ) : null}
      <AuthError message={error} />
    </VStack>
  );
}
