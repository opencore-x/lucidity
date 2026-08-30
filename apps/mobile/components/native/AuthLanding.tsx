import * as React from 'react';
import { Asset } from 'expo-asset';
import { Host, VStack, HStack, Spacer, Image, Text as UIText } from '@expo/ui/swift-ui';
import {
  frame,
  padding,
  font,
  foregroundStyle,
  resizable,
  multilineTextAlignment,
} from '@/lib/ui/modifiers';
import { useLocalAssetUri } from '@/hooks/useLocalAssetUri';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import { SocialConnections } from '@/components/social-connections';
import { PrimaryButton, AuthLink } from '@/components/native/AuthForm';
import { AuthSheet } from '@/components/native/AuthSheet';
import { useAuthSheetStore, type AuthStep } from '@/stores/authSheetStore';

const MUTED_GRAY = '#8E8E93';
/** The artwork is drawn on pure black, so the screen has to be too or it sits in a box. */
const HERO_BACKDROP = '#000000';
const HERO_SIZE = 240;

// The launch screen's own image (app.config.ts, `expo-splash-screen`). Reusing it means the
// splash doesn't cut to a different picture — it settles into this one.
const heroAsset = Asset.fromModule(require('@/assets/images/splash.png'));

/**
 * The signed-out landing: the glass mark from the launch screen, the wordmark, and the
 * ways in. Every actual form lives in `AuthSheet`, over the top of this.
 *
 * What it replaces: signing out dropped you straight onto a grey grouped-list form
 * titled "Sign in", which is the one screen a new person sees first and said nothing
 * about what they were signing in to.
 *
 * Fixed dark, not theme-aware. The app is dark by default (`useColorScheme`) and the
 * artwork is a photograph on black — there is no light-mode version of it, and a white
 * screen would frame it in a visible square.
 */
export function AuthLanding({ initialStep }: { initialStep?: AuthStep }) {
  const heroUri = useLocalAssetUri(heroAsset);
  const largeScreen = useIsLargeScreen();
  const open = useAuthSheetStore((s) => s.open);

  // Arriving from an invitation opens the sheet on the step the invite decided.
  React.useEffect(() => {
    if (initialStep) open(initialStep);
  }, [initialStep, open]);

  const openSignIn = React.useCallback(() => open('sign-in'), [open]);
  const openSignUp = React.useCallback(() => open('sign-up'), [open]);

  return (
    <Host style={{ flex: 1, backgroundColor: HERO_BACKDROP }} colorScheme="dark">
      <VStack
        spacing={0}
        modifiers={[
          frame({ maxWidth: Infinity, maxHeight: Infinity }),
          padding({ horizontal: 24, bottom: 16 }),
        ]}>
        <Spacer />
        {/* Renders nothing until the asset resolves rather than reserving a blank box —
            on device it is already local, so this is a development-only frame or two. */}
        {heroUri ? (
          <Image
            uiImage={heroUri}
            modifiers={[resizable(), frame({ width: HERO_SIZE, height: HERO_SIZE })]}
          />
        ) : null}
        <VStack spacing={6} modifiers={[padding({ top: 12 })]}>
          <UIText modifiers={[font({ size: 34, weight: 'bold' })]}>Lucidity</UIText>
          <UIText
            modifiers={[
              font({ size: 16 }),
              foregroundStyle(MUTED_GRAY),
              multilineTextAlignment('center'),
            ]}>
            Your personal assistant, on your own hardware.
          </UIText>
        </VStack>
        <Spacer />

        <VStack
          spacing={12}
          modifiers={[
            // Centred into a readable column on iPad; full width on a phone (#305).
            frame({ maxWidth: largeScreen ? READABLE_CONTENT_WIDTH : Infinity }),
            padding({ bottom: 8 }),
          ]}>
          <SocialConnections />
          <PrimaryButton label="Continue with email" onPress={openSignIn} />
          <AuthLink label="New here? Create an account" onPress={openSignUp} muted />
        </VStack>

        {/* The sheet is presented from this host. Anchored at zero height so its own
            (invisible) view doesn't push the layout above it around. */}
        <HStack modifiers={[frame({ height: 0 })]}>
          <AuthSheet />
        </HStack>
      </VStack>
    </Host>
  );
}
