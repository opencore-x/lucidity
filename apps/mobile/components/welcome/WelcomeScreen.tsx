import * as React from 'react';
import { Alert } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import {
  Host,
  List,
  Section,
  HStack,
  VStack,
  Spacer,
  Button,
  Image,
  Toggle,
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
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { ListBottomInset } from '@/components/native/ListBottomInset';
import { Monogram } from '@/components/native/Monogram';
import { useNavPrefsStore } from '@/stores/navPrefsStore';
import { useDiscoverableOrganizations } from '@/hooks/useOrganizations';
import { useJoinDiscoverable } from '@/components/native/DiscoverOrg';
import { requestNotificationPermissions } from '@/lib/notifications';

const MUTED = '#8E8E93';
/** `TabDestination.key`, not the route segment — what the bar persists is the destination. */
const CODE_KEY = 'code';

/**
 * The one screen between signing in and the app. iOS half; `WelcomeScreen.android.tsx`
 * is the Android twin, picked up by Metro's platform resolution at the import in
 * `app/welcome.tsx`. Nothing here changed when that twin was added.
 *
 * Three things that already exist and had nowhere to be asked: whether you code
 * (which decides if Code gets a tab slot), the organization your email domain
 * already matches, and permission to notify you. Every one of them also lives in
 * Settings, so skipping costs nothing — which is what makes it fair to show at all.
 *
 * One screen, not a carousel. Linear asks two questions and Slack asks three; the
 * failure mode here is six screens nobody reads and a "Skip" people learn to hit
 * before the first one has rendered.
 *
 * Notifications are asked for on a TAP rather than on mount. A permission prompt
 * that appears while someone is still reading is the one they deny — and iOS only
 * lets you ask once.
 */
export function WelcomeScreen() {
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const accent = scheme === 'dark' ? '#0A84FF' : '#007AFF';

  const barSlots = useNavPrefsStore((s) => s.barSlots);
  const toggleSlot = useNavPrefsStore((s) => s.toggleSlot);
  const completeOnboarding = useNavPrefsStore((s) => s.completeOnboarding);

  const { data: discoverable = [] } = useDiscoverableOrganizations();
  const { join, pending: joinPending } = useJoinDiscoverable();

  const [notificationsAsked, setNotificationsAsked] = React.useState(false);
  const codeOn = barSlots.includes(CODE_KEY);

  const handleNotifications = React.useCallback(async () => {
    setNotificationsAsked(true);
    const granted = await requestNotificationPermissions();
    if (!granted) {
      // Not a failure worth blocking on — the in-app feed works either way. Say what
      // was lost rather than nothing, so it isn't a button that silently did nothing.
      Alert.alert(
        'No notifications',
        'You can still see everything under Activity. Turn them on later in iOS Settings if you change your mind.'
      );
    }
  }, []);

  const handleDone = React.useCallback(() => {
    completeOnboarding();
    router.replace('/');
  }, [completeOnboarding, router]);

  return (
    <>
      <Stack.Screen options={{ title: 'Welcome', headerBackVisible: false }} />
      <Host style={{ flex: 1 }} colorScheme={scheme}>
        <List modifiers={[listStyle('insetGrouped')]}>
          <Section>
            <VStack alignment="leading" spacing={6} modifiers={[padding({ vertical: 8 })]}>
              <UIText modifiers={[font({ size: 22, weight: 'semibold' })]}>
                A couple of questions
              </UIText>
              <UIText modifiers={[font({ size: 15 }), foregroundStyle(MUTED)]}>
                All of this is in Settings too, so skip anything you are not sure about.
              </UIText>
            </VStack>
          </Section>

          {/* Only when there's actually a match. An empty "join your organization"
              section on a personal address is a dead end that makes the app look
              like it expected something it didn't get. */}
          {discoverable.length > 0 ? (
            <Section
              title="Your team is already here"
              footer={
                <UIText>
                  Matched on your email domain. You can also join later from Settings.
                </UIText>
              }>
              {discoverable.map((preview) => (
                <HStack key={preview.id} spacing={12}>
                  <Monogram
                    name={preview.name}
                    handle={preview.handle}
                    avatarUrl={preview.avatarUrl}
                    size={28}
                  />
                  <VStack alignment="leading" spacing={1}>
                    <UIText>{preview.name}</UIText>
                    <UIText modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
                      {`${preview.memberCount} ${preview.memberCount === 1 ? 'member' : 'members'}`}
                    </UIText>
                  </VStack>
                  <Spacer />
                  {preview.requestPending ? (
                    <UIText modifiers={[font({ size: 15 }), foregroundStyle(MUTED)]}>
                      Requested
                    </UIText>
                  ) : (
                    <Button
                      label={preview.joinMode === 'auto_join' ? 'Join' : 'Ask to join'}
                      onPress={() => join(preview)}
                    />
                  )}
                </HStack>
              ))}
            </Section>
          ) : null}

          {/* The question this screen exists for. Code defaults OFF, so without
              asking, a developer never finds out the app can drive Claude Code —
              the switch is in Settings with nothing pointing at it. */}
          <Section
            title="Do you write code?"
            footer={
              <UIText>
                With a connected computer, Lucid can work in your approved repos. Off just means it
                is not on the tab bar — it stays in the menu behind the chevron either way.
              </UIText>
            }>
            <Toggle label="Show Code" isOn={codeOn} onIsOnChange={() => toggleSlot(CODE_KEY)} />
          </Section>

          <Section
            title="Notifications"
            footer={
              <UIText>
                For things assigned to you, and comments on what you own. Everything shows up under
                Activity whether or not you allow these.
              </UIText>
            }>
            <Button onPress={handleNotifications} modifiers={[buttonStyle('plain')]}>
              <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                <Image
                  systemName={notificationsAsked ? 'checkmark.circle.fill' : 'bell.badge'}
                  size={17}
                  color={accent}
                  modifiers={[frame({ width: 26, alignment: 'center' })]}
                />
                <UIText>{notificationsAsked ? 'Asked' : 'Allow notifications'}</UIText>
                <Spacer />
              </HStack>
            </Button>
          </Section>

          <Section
            title="Optional computer"
            footer={
              <UIText>
                Tasks, projects, collaboration, and journal storage work through Lucidity without a
                computer. Connect one for AI conversations, local files, coding, and scheduled agent
                work.
              </UIText>
            }>
            <Button label="Connect a computer" onPress={() => router.push('/connect-computer')} />
          </Section>
          <Section>
            <Button onPress={handleDone} modifiers={[buttonStyle('plain')]}>
              <HStack modifiers={[contentShape(shapes.rectangle())]}>
                <Spacer />
                <UIText modifiers={[font({ size: 17, weight: 'semibold' })]}>
                  {joinPending ? 'One moment…' : 'Use Lucidity now'}
                </UIText>
                <Spacer />
              </HStack>
            </Button>
          </Section>

          <ListBottomInset />
        </List>
      </Host>
    </>
  );
}
