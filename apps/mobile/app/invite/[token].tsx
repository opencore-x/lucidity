import { openContentReport } from '@/lib/reportContent';
import * as React from 'react';
import { Alert } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '@clerk/clerk-expo';
import {
  Host,
  List,
  Section,
  HStack,
  VStack,
  Spacer,
  Button,
  Image,
  Text as UIText,
} from '@expo/ui/swift-ui';
import {
  listStyle,
  frame,
  font,
  foregroundStyle,
  buttonStyle,
  contentShape,
  shapes,
  padding,
  multilineTextAlignment,
} from '@/lib/ui/modifiers';
import {
  LINK_MUTED as MUTED,
  LinkMessage,
  NotNowSection,
  SignInChoices,
} from '@/components/native/LinkLanding';
import { useColorScheme } from '@/hooks/useColorScheme';
import { Monogram } from '@/components/native/Monogram';
import { OrgRoleChip } from '@/components/native/OrgChips';
import { useInvitationPreview, useAcceptInvitation } from '@/hooks/useOrganizations';
import { usePendingInviteStore } from '@/stores/pendingInviteStore';

/**
 * Where an emailed invitation lands: /invite/<token>.
 *
 * The one screen in the app that has to work with nobody signed in — the recipient
 * is, by definition, someone who may not have an account yet. So it reads the
 * unauthenticated preview first and says who invited them and to what, before
 * asking for anything. "Ankit invited you to Neucleosoft" is the difference between
 * a link someone opens and one they assume is phishing; "sign in to see what this
 * is" is the loop invitations exist to break.
 *
 * Signing in from here does NOT navigate — Clerk flips `isSignedIn` and the root
 * `Stack.Protected` rebuilds the tree, so this screen is gone before there is an
 * account to accept with. The token is parked in `pendingInviteStore` on the way
 * out and the tabs layout redirects back to it on the way in.
 *
 * Accepting is never automatic, even for someone already signed in. Joining an
 * organization puts your name on a roster other people read; it takes a tap.
 */
export default function InviteScreen() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const router = useRouter();
  const { isSignedIn, isLoaded } = useAuth();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const accent = scheme === 'dark' ? '#0A84FF' : '#007AFF';

  const setPendingInvite = usePendingInviteStore((s) => s.setPendingInvite);
  const clearPendingInvite = usePendingInviteStore((s) => s.clearPendingInvite);

  const { data: invite, isLoading, error } = useInvitationPreview(token);
  const accept = useAcceptInvitation();
  const [joined, setJoined] = React.useState<{ name: string; handle: string } | null>(null);

  // Plain binding first — the React Compiler rejects a `useCallback` whose declared
  // dependency is `invite?.email` while the body reads `invite.email`.
  const invitedEmail = invite?.email;

  const handleSignIn = React.useCallback(
    (mode: 'sign-in' | 'sign-up') => {
      if (token) setPendingInvite(token);
      // The address is already known, so don't make them type it — and typing a
      // different one still works, since the invitation isn't bound to the account
      // that accepts it.
      // One signed-out route now; `step` picks which form its sheet opens on.
      const params = { step: mode, ...(invitedEmail ? { email: invitedEmail } : {}) };
      router.push({ pathname: '/(auth)/sign-in', params });
    },
    [token, invitedEmail, router, setPendingInvite],
  );

  const handleAccept = React.useCallback(async () => {
    if (!token) return;
    try {
      const result = await accept.mutateAsync(token);
      clearPendingInvite();
      setJoined({ name: result.organization.name, handle: result.organization.handle });
    } catch (e) {
      Alert.alert(
        'Could not join',
        e instanceof Error ? e.message : 'Something went wrong. Try the link again.',
      );
    }
  }, [token, accept, clearPendingInvite]);

  const handleDismiss = React.useCallback(() => {
    clearPendingInvite();
    router.replace('/');
  }, [clearPendingInvite, router]);

  const body = () => {
    if (!isLoaded || isLoading) {
      return <LinkMessage title="Opening your invitation…" />;
    }

    // Unknown, revoked, or a typo'd token — the API answers 404 for all three on
    // purpose, so there is nothing more specific to say here.
    if (error || !invite) {
      return (
        <LinkMessage
          title="This invitation isn't valid"
          detail="It may have been revoked, or already used by someone else. Ask whoever invited you to send a new one."
          action={{ label: 'Continue to Lucidity', onPress: handleDismiss }}
          accent={accent}
        />
      );
    }

    if (joined) {
      return (
        <LinkMessage
          title={`You're in — ${joined.name}`}
          detail="Their projects are on your Projects screen now, and the Team tab is on your tab bar."
          action={{
            label: `Open ${joined.name}`,
            onPress: () => router.replace(`/org/${joined.handle}`),
          }}
          accent={accent}
        />
      );
    }

    if (invite.status === 'expired') {
      return (
        <LinkMessage
          title="This invitation has expired"
          detail={`Invitations to ${invite.organization.name} last 30 days. Ask them to send another one.`}
          action={{ label: 'Continue to Lucidity', onPress: handleDismiss }}
          accent={accent}
        />
      );
    }

    if (invite.status === 'accepted') {
      return (
        <LinkMessage
          title="This invitation has already been used"
          detail={`If that was you, ${invite.organization.name} is already on your Projects screen.`}
          action={{ label: 'Continue to Lucidity', onPress: handleDismiss }}
          accent={accent}
        />
      );
    }

    return (
      <>
        <Section>
          <VStack spacing={12} modifiers={[padding({ vertical: 20 })]}>
            <Monogram
              name={invite.organization.name}
              handle={invite.organization.handle}
              avatarUrl={invite.organization.avatarUrl}
              size={64}
            />
            <UIText
              modifiers={[
                font({ size: 22, weight: 'semibold' }),
                multilineTextAlignment('center'),
              ]}>
              {invite.invitedBy
                ? `${invite.invitedBy} invited you to ${invite.organization.name}`
                : `You've been invited to ${invite.organization.name}`}
            </UIText>
            <HStack spacing={8}>
              <UIText modifiers={[font({ size: 15 }), foregroundStyle(MUTED)]}>as</UIText>
              <OrgRoleChip role={invite.role} />
            </HStack>
          </VStack>
        </Section>

        {isSignedIn && invite.organization.id && <Section>
          {invite.invitedByUserId && <Button label="Report sender profile" onPress={() => openContentReport('profile', invite.invitedByUserId!)} />}
          <Button label="Report organization" onPress={() => openContentReport('organization', invite.organization.id!)} />
        </Section>}
        <Section
          footer={
            <UIText>
              {isSignedIn
                ? 'Joining shares your name and handle with everyone in the organization, and puts their projects on your Projects screen.'
                : `Sent to ${invite.email}. You can sign in with any address — the invitation isn't tied to that one.`}
            </UIText>
          }>
          {isSignedIn ? (
            <Button onPress={handleAccept} modifiers={[buttonStyle('plain')]}>
              <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                <Image
                  systemName="person.badge.plus"
                  size={17}
                  color={accent}
                  modifiers={[frame({ width: 26, alignment: 'center' })]}
                />
                <UIText modifiers={[font({ size: 17, weight: 'semibold' })]}>
                  {accept.isPending ? 'Joining…' : `Join ${invite.organization.name}`}
                </UIText>
                <Spacer />
              </HStack>
            </Button>
          ) : (
            <SignInChoices accent={accent} onChoose={handleSignIn} />
          )}
        </Section>

        <NotNowSection onPress={handleDismiss} />
      </>
    );
  };

  return (
    <>
      <Stack.Screen options={{ title: 'Invitation', headerBackVisible: false }} />
      <Host style={{ flex: 1 }} colorScheme={scheme}>
        <List modifiers={[listStyle('insetGrouped')]}>{body()}</List>
      </Host>
    </>
  );
}
