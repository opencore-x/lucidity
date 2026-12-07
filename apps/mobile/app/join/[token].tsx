import * as React from 'react';
import { Alert } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '@clerk/clerk-expo';
import { Host, List, Section, HStack, VStack, Spacer, Button, Image, Text as UIText } from '@expo/ui/swift-ui';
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
  LINK_MUTED,
  LinkMessage,
  NotNowSection,
  SignInChoices,
} from '@/components/native/LinkLanding';
import { Monogram } from '@/components/native/Monogram';
import { ApiError } from '@/api/client';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useJoinPreview, useJoinByLink } from '@/hooks/useOrganizations';
import { openContentReport } from '@/lib/reportContent';
import { usePendingInviteStore } from '@/stores/pendingInviteStore';

/**
 * Where an organization's join link lands: /join/<token>.
 *
 * The sibling of /invite/<token> and bound by the same rules. It works signed out,
 * signing in doesn't navigate so the token is parked for the tabs layout to bring
 * back, and nothing is joined or requested without a tap.
 */
export default function JoinScreen() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const router = useRouter();
  const { isSignedIn, isLoaded } = useAuth();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const accent = scheme === 'dark' ? '#0A84FF' : '#007AFF';

  const setPendingJoin = usePendingInviteStore((s) => s.setPendingJoin);
  const clearPendingJoin = usePendingInviteStore((s) => s.clearPendingJoin);

  const preview = useJoinPreview(isLoaded ? token : undefined, Boolean(isSignedIn));
  const join = useJoinByLink();
  const [outcome, setOutcome] = React.useState<'joined' | 'requested' | 'already_member' | null>(
    null,
  );

  const handleSignIn = (mode: 'sign-in' | 'sign-up') => {
    if (token) setPendingJoin(token);
    router.push({ pathname: '/(auth)/sign-in', params: { step: mode } });
  };

  const handleJoin = async () => {
    if (!token || join.isPending) return;
    try {
      const result = await join.mutateAsync(token);
      clearPendingJoin();
      setOutcome(result.status);
    } catch (e) {
      Alert.alert(
        'Could not join',
        e instanceof Error ? e.message : 'Something went wrong. Try the link again.',
      );
    }
  };

  const handleDismiss = () => {
    clearPendingJoin();
    router.replace('/');
  };

  const done = { label: 'Continue to Lucidity', onPress: handleDismiss };

  const body = () => {
    const org = preview.data;

    if (!org) {
      // Only a 404 means the link itself is dead. Anything else keeps the token, so
      // a bad connection doesn't throw away the way back in.
      if (preview.error instanceof ApiError && preview.error.status === 404) {
        return (
          <LinkMessage
            title="This invite link isn't valid"
            detail="It may have been reset. Ask whoever sent it for a new one."
            action={done}
            accent={accent}
          />
        );
      }
      if (preview.error) {
        return (
          <>
            <LinkMessage
              title="Couldn't open this link"
              detail="Check your connection and try again."
              action={{ label: 'Try again', onPress: () => void preview.refetch() }}
              accent={accent}
            />
            <NotNowSection onPress={handleDismiss} />
          </>
        );
      }
      return <LinkMessage title="Opening your link…" />;
    }

    // `invite_only` is how the signed-in preview says "you're already in it".
    const member = outcome === 'already_member' || org.joinMode === 'invite_only';
    if (outcome === 'joined' || member) {
      return (
        <LinkMessage
          title={outcome === 'joined' ? `You're in: ${org.name}` : `You're already in ${org.name}`}
          detail="Their projects are on your Projects screen."
          action={{
            label: `Open ${org.name}`,
            onPress: () => {
              clearPendingJoin();
              router.replace(`/org/${org.handle}`);
            },
          }}
          accent={accent}
        />
      );
    }

    const direct = org.joinMode === 'auto_join';
    const waiting = !direct && 'requestPending' in org && org.requestPending;
    if (outcome === 'requested' || waiting) {
      return (
        <LinkMessage
          title={`You've asked to join ${org.name}`}
          detail="An admin has to approve it. Their projects appear once they do."
          action={done}
          accent={accent}
        />
      );
    }

    const organizationId = 'id' in org ? org.id : undefined;
    const label = direct ? `Join ${org.name}` : `Ask to join ${org.name}`;

    return (
      <>
        <Section>
          <VStack spacing={12} modifiers={[padding({ vertical: 20 })]}>
            <Monogram name={org.name} handle={org.handle} avatarUrl={org.avatarUrl} size={64} />
            <UIText
              modifiers={[font({ size: 22, weight: 'semibold' }), multilineTextAlignment('center')]}>
              {label}
            </UIText>
            <UIText modifiers={[font({ size: 15 }), foregroundStyle(LINK_MUTED)]}>
              {`@${org.handle}`}
            </UIText>
          </VStack>
        </Section>

        {organizationId ? (
          <Section>
            <Button
              label="Report organization"
              onPress={() => openContentReport('organization', organizationId)}
            />
          </Section>
        ) : null}

        <Section
          footer={
            <UIText>
              {direct
                ? 'Joining shares your name and handle with everyone in the organization.'
                : 'An admin has to approve you. They will see your name and handle.'}
            </UIText>
          }>
          {isSignedIn ? (
            <Button onPress={handleJoin} modifiers={[buttonStyle('plain')]}>
              <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                <Image
                  systemName="person.badge.plus"
                  size={17}
                  color={accent}
                  modifiers={[frame({ width: 26, alignment: 'center' })]}
                />
                <UIText modifiers={[font({ size: 17, weight: 'semibold' })]}>
                  {join.isPending ? 'Sending…' : label}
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
      <Stack.Screen options={{ title: 'Join', headerBackVisible: false }} />
      <Host style={{ flex: 1 }} colorScheme={scheme}>
        <List modifiers={[listStyle('insetGrouped')]}>{body()}</List>
      </Host>
    </>
  );
}
