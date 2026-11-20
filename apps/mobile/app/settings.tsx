import { useTaskSync } from '@/lib/local-sync/TaskSyncProvider';
import { taskSyncLabel } from '@/lib/local-sync/task-status';
import * as React from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import { version as packageVersion } from '../package.json';
import {
  Host,
  List,
  Section,
  Text,
  Button,
  Image,
  HStack,
  VStack,
  Spacer,
} from '@expo/ui/swift-ui';
import {
  padding,
  listStyle,
  scrollDismissesKeyboard,
  frame,
  foregroundStyle,
  buttonStyle,
  font,
  lineLimit,
  contentShape,
  shapes,
  listSectionMargins,
} from '@/lib/ui/modifiers';
import { LARGE_TITLE_CONTENT_GAP } from '@/lib/headerConfig';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useTabSlots } from '@/hooks/useTabSlots';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import { useRouter, type Href } from 'expo-router';
import { useMe } from '@/hooks/useMe';
import { useSignOut } from '@/hooks/useSignOut';
import { useHandlePromptStore } from '@/stores/handlePromptStore';
import { useRunningApp } from '@/hooks/useAppUpdates';
import { Monogram } from '@/components/native/Monogram';
import { API_KEY_FOOTER } from '@/lib/apiKeyCopy';
import { openPrivacyPolicy, openSupport, openTerms } from '@/lib/legalLinks';
import { useAiConsent } from '@/hooks/useAiConsent';

const MUTED_GRAY = '#8E8E93';

/**
 * A grouped-list navigation row: a tinted leading icon in a fixed-width column, a
 * primary-colored label, and a trailing chevron. `plain` button style so the label
 * stays primary text — a default Button would tint the whole row with the accent.
 *
 * `contentShape` is load-bearing, not decoration: a plain-style Button hit-tests only
 * where its label actually DRAWS, so without it the gap the Spacer opens up between
 * the label and the chevron — most of the row — is dead to touch.
 */
function NavRow({
  systemImage,
  label,
  detail,
  accent,
  chevron,
  onPress,
}: {
  systemImage: React.ComponentProps<typeof Image>['systemName'];
  label: string;
  /** Secondary text before the chevron, the iOS "current value" idiom. */
  detail?: string;
  accent: string;
  chevron: string;
  onPress: () => void;
}) {
  return (
    <Button onPress={onPress} modifiers={[buttonStyle('plain')]}>
      <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
        <Image
          systemName={systemImage}
          size={17}
          color={accent}
          modifiers={[frame({ width: 26, alignment: 'center' })]}
        />
        {Platform.OS === 'android' && detail ? (
          <VStack spacing={3} alignment="leading" modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
            <Text>{label}</Text>
            <Text modifiers={[font({ size: 14 }), foregroundStyle(MUTED_GRAY)]}>{detail}</Text>
          </VStack>
        ) : <Text>{label}</Text>}
        {Platform.OS === 'android' && detail ? null : <Spacer />}
        {detail && Platform.OS !== 'android' ? (
          <Text modifiers={[foregroundStyle(MUTED_GRAY), lineLimit(1)]}>{detail}</Text>
        ) : null}
        <Image systemName="chevron.right" size={13} color={chevron} />
      </HStack>
    </Button>
  );
}

/**
 * The account card at the top of Settings — avatar, name, @handle, chevron.
 *
 * Taller than a nav row on purpose: this is the iOS Apple-ID-card idiom, where your
 * account sits above everything else rather than reading as one more setting. It's the
 * second door to your own profile (the avatar menu is the other), and the one people
 * reach for by habit.
 *
 * Hidden until a handle exists, because /profile keys on it — someone who hasn't been
 * through the onboarding gate has nothing to open.
 */
function AccountRow({
  name,
  handle,
  avatarUrl,
  chevron,
  onPress,
}: {
  name: string;
  handle: string;
  avatarUrl: string | null;
  chevron: string;
  onPress: () => void;
}) {
  return (
    <Button onPress={onPress} modifiers={[buttonStyle('plain')]}>
      <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
        <Monogram name={name} handle={handle} avatarUrl={avatarUrl} size={54} />
        <VStack spacing={2} alignment="leading">
          <Text modifiers={[font({ size: 19, weight: 'semibold' }), lineLimit(1)]}>{name}</Text>
          <Text modifiers={[font({ size: 14 }), foregroundStyle(MUTED_GRAY), lineLimit(1)]}>
            {`@${handle}`}
          </Text>
        </VStack>
        <Spacer />
        <Image systemName="chevron.right" size={13} color={chevron} />
      </HStack>
    </Button>
  );
}

/**
 * Settings — a nav-first native grouped `List` (the iOS Settings idiom). Everyday
 * config lives behind drill-in rows (Voice, Computer, API Key); Developer Mode reveals
 * the backend/relay plumbing. Heavy config moved out into its own screens so each
 * screen stays simple and internally consistent.
 */
export default function SettingsScreen() {
  const taskSync = useTaskSync();
  const { data: aiConsent } = useAiConsent();
  // The row's own summary is the bar in its actual order — the one thing worth reading without
  // opening the editor, and it doubles as confirmation that a change stuck.
  const { destinations: barDestinations } = useTabSlots();
  const barSummary = barDestinations.map((d) => d.label).join(', ');
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const router = useRouter();
  // iOS systemBlue (adaptive) for the leading nav icons.
  const accent = scheme === 'dark' ? '#0A84FF' : '#007AFF';
  const chevron = scheme === 'dark' ? '#5B5B5F' : '#C7C7CC';
  const { width: windowWidth } = useWindowDimensions();
  const largeScreen = useIsLargeScreen();
  // Center the grouped list into a readable column on a wide iPad; no-op on a phone (#303).
  const gutter = largeScreen ? Math.max(0, (windowWidth - READABLE_CONTENT_WIDTH) / 2) : 0;

  const me = useMe().data;
  const signOut = useSignOut();
  const openHandlePrompt = useHandlePromptStore((s) => s.open);

  const running = useRunningApp(packageVersion);

  return (
    <Host style={{ flex: 1 }} colorScheme={scheme}>
      <List
        modifiers={[
          listStyle('insetGrouped'),
          scrollDismissesKeyboard('interactively'),
          padding({ horizontal: gutter }),
        ]}>
        {me?.handle ? (
          <Section
            modifiers={[listSectionMargins({ length: LARGE_TITLE_CONTENT_GAP, edges: 'top' })]}>
            <AccountRow
              name={me.name}
              handle={me.handle}
              avatarUrl={me.avatarUrl}
              chevron={chevron}
              onPress={() => router.push(`/profile/${me.handle}`)}
            />
          </Section>
        ) : null}

        {/* Signing out, blocked people and deletion live on the profile behind the card
            above. Without a handle, or while the account hasn't loaded, there is no card,
            so the two ways out stay reachable here. */}
        {me?.handle ? null : (
          <Section
            title="Account"
            modifiers={[listSectionMargins({ length: LARGE_TITLE_CONTENT_GAP, edges: 'top' })]}>
            <NavRow systemImage="at" label="Pick a handle" accent={accent} chevron={chevron} onPress={openHandlePrompt} />
            <NavRow systemImage="rectangle.portrait.and.arrow.right" label="Sign out" accent={accent} chevron={chevron} onPress={signOut} />
            <NavRow systemImage="trash" label="Delete account" accent={accent} chevron={chevron} onPress={() => router.push('/account/delete')} />
          </Section>
        )}

        <Section title="Lucid">
          <NavRow systemImage="brain" label="Memory" accent={accent} chevron={chevron} onPress={() => router.push('/memory' as Href)} />
          <NavRow systemImage="bell" label="Private follow-ups" accent={accent} chevron={chevron} onPress={() => router.push('/followups' as Href)} />
          <NavRow
            systemImage="waveform"
            label="Voice"
            accent={accent}
            chevron={chevron}
            onPress={() => router.push('/voice')}
          />
          <NavRow
            systemImage="gearshape.2.fill"
            label="Computer"
            accent={accent}
            chevron={chevron}
            onPress={() => router.push('/connect-computer')}
          />
          <NavRow systemImage="desktopcomputer" label="Devices" accent={accent} chevron={chevron} onPress={() => router.push('/devices')} />
          <NavRow systemImage="tray" label="Repository requests" accent={accent} chevron={chevron} onPress={() => router.push('/repository-requests')} />
          <NavRow systemImage="clock.arrow.circlepath" label="Automations" accent={accent} chevron={chevron} onPress={() => router.push('/automations' as Href)} />
          {Platform.OS === 'ios' && (
            <NavRow
              systemImage="applewatch"
              label="Apple Watch"
              accent={accent}
              chevron={chevron}
              onPress={() => router.push('/apple-watch' as Href)}
            />
          )}
        </Section>

        {/* Not everyone here is a developer. Someone who only files purchase requests has a
            quarter of their tab bar pointing at a terminal, and someone who lives in Today has to
            go through a menu to reach it — so the bar is theirs to arrange. A drill-in rather than
            switches inline: it now carries an order and a live preview, which is more than a
            settings group should try to hold.
            The summary is the arrangement itself, which is the one thing worth seeing from here. */}
        <Section
          title="Appearance"
          footer={
            <Text>
              Choose which destinations sit on the bar and in what order. Everything else stays in
              the menu behind the chevron, so nothing goes missing.
            </Text>
          }>
          <NavRow
            systemImage="rectangle.bottomthird.inset.filled"
            label="Tab bar"
            detail={barSummary}
            accent={accent}
            chevron={chevron}
            onPress={() => router.push('/tab-bar')}
          />
        </Section>

        {Platform.OS === 'ios' && <Section title="Coding sessions">
          <NavRow systemImage="terminal" label="Live Activities" accent={accent} chevron={chevron} onPress={() => router.push('/live-activities' as Href)} />
        </Section>}

        <Section title="Tasks">
          {taskSync ? <NavRow systemImage="arrow.triangle.2.circlepath" label="Saved tasks" detail={taskSyncLabel(taskSync)} accent={accent} chevron={chevron} onPress={() => router.push('/task-sync' as Href)} /> : null}
          <NavRow systemImage="trash" label="Trash" accent={accent} chevron={chevron}
            onPress={() => router.push('/trash' as Href)} />
          {aiConsent?.available ? <NavRow systemImage="sparkles" label="AI features" detail={aiConsent.granted ? 'On' : 'Off'} accent={accent} chevron={chevron} onPress={() => router.push('/ai-features' as Href)} /> : null}
        </Section>

        <Section title="Collaboration">
          <NavRow
            systemImage="building.2.fill"
            label="Organizations"
            accent={accent}
            chevron={chevron}
            onPress={() => router.push('/organizations')}
          />
        </Section>

        <Section title="Access" footer={<Text>{API_KEY_FOOTER}</Text>}>
          <NavRow
            systemImage="key.fill"
            label="API Key"
            accent={accent}
            chevron={chevron}
            onPress={() => router.push('/api-key')}
          />
        </Section>

        <Section title="About">
          <NavRow systemImage="lock.shield" label="Privacy policy" accent={accent} chevron={chevron} onPress={() => void openPrivacyPolicy()} />
          <NavRow systemImage="doc.text" label="Terms of service" accent={accent} chevron={chevron} onPress={() => void openTerms()} />
          <NavRow systemImage="envelope" label="Contact support" accent={accent} chevron={chevron} onPress={() => void openSupport()} />
        </Section>

        <Section>
          <HStack>
            <Text modifiers={[foregroundStyle(MUTED_GRAY)]}>Version</Text>
            <Spacer />
            <Text modifiers={[foregroundStyle(MUTED_GRAY)]}>{running.version}</Text>
          </HStack>
          <HStack>
            <Text modifiers={[foregroundStyle(MUTED_GRAY)]}>Update</Text>
            <Spacer />
            <Text modifiers={[foregroundStyle(MUTED_GRAY)]}>{running.update}</Text>
          </HStack>
          {running.source ? (
            <HStack>
              <Text modifiers={[foregroundStyle(MUTED_GRAY)]}>Commit</Text>
              <Spacer />
              <Text modifiers={[foregroundStyle(MUTED_GRAY)]}>{running.source}</Text>
            </HStack>
          ) : null}
        </Section>
      </List>
    </Host>
  );
}
