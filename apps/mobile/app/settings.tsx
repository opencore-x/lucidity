import * as React from 'react';
import { Alert, useWindowDimensions } from 'react-native';
import Constants from 'expo-constants';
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
  Toggle,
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
import { useNavPrefsStore } from '@/stores/navPrefsStore';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import { useRouter } from 'expo-router';
import { useEnvStore } from '@/stores/envStore';
import { useMe } from '@/hooks/useMe';
import { Monogram } from '@/components/native/Monogram';

const MUTED_GRAY = '#8E8E93';

const API_KEY_FOOTER =
  'Connect AI assistants (Claude Desktop, Cursor) and enable ultra-fast task capture from your iPhone Lock Screen via iOS Shortcuts.';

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
  accent,
  chevron,
  onPress,
}: {
  systemImage: React.ComponentProps<typeof Image>['systemName'];
  label: string;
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
        <Text>{label}</Text>
        <Spacer />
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
          <Text modifiers={[font({ size: 19, weight: 'semibold' }), lineLimit(1)]}>
            {name}
          </Text>
          <Text
            modifiers={[
              font({ size: 14 }),
              foregroundStyle(MUTED_GRAY),
              lineLimit(1),
            ]}>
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
 * config lives behind drill-in rows (Voice, Daemon, API Key); Developer Mode reveals
 * the backend/relay plumbing. Heavy config moved out into its own screens so each
 * screen stays simple and internally consistent.
 */
export default function SettingsScreen() {
  const hiddenTabRoutes = useNavPrefsStore((s) => s.hiddenTabRoutes);
  const { applicable: tabDestinations } = useTabSlots();
  const toggleTab = useNavPrefsStore((s) => s.toggleTab);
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

  const orbsUnlocked = useEnvStore((s) => s.orbsUnlocked);
  const setOrbsUnlocked = useEnvStore((s) => s.setOrbsUnlocked);

  const appVersion = Constants.expoConfig?.version ?? '1.0.0';
  // Tap the version row five times to reveal the hidden Thinking Orbs gallery (the classic
  // build-number easter egg). Counter is a ref so taps don't re-render; the unlock flag is what sticks.
  const orbTaps = React.useRef(0);
  const bumpOrbTaps = React.useCallback(() => {
    if (orbsUnlocked) return;
    orbTaps.current += 1;
    if (orbTaps.current >= 5) {
      orbTaps.current = 0;
      setOrbsUnlocked(true);
      Alert.alert('Thinking Orbs unlocked', 'Find the gallery near the bottom of Settings.');
    }
  }, [orbsUnlocked, setOrbsUnlocked]);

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
            modifiers={[
              listSectionMargins({ length: LARGE_TITLE_CONTENT_GAP, edges: 'top' }),
            ]}>
            <AccountRow
              name={me.name}
              handle={me.handle}
              avatarUrl={me.avatarUrl}
              chevron={chevron}
              onPress={() => router.push(`/profile/${me.handle}`)}
            />
          </Section>
        ) : null}

        {/* Carries the top gap only when the account card above it isn't rendered — the
            air belongs under the large title, not between two sections. */}
        <Section
          title="Lucid"
          modifiers={
            me?.handle
              ? []
              : [listSectionMargins({ length: LARGE_TITLE_CONTENT_GAP, edges: 'top' })]
          }>
          <NavRow
            systemImage="waveform"
            label="Voice"
            accent={accent}
            chevron={chevron}
            onPress={() => router.push('/voice')}
          />
          <NavRow
            systemImage="gearshape.2.fill"
            label="Daemon"
            accent={accent}
            chevron={chevron}
            onPress={() => router.push('/lucid-daemon')}
          />
        </Section>

        {/* Not everyone here is a developer. Someone who only files purchase requests has a
            quarter of their tab bar pointing at a terminal, so the bar is theirs to set. Turning a
            slot off moves it into the overflow menu rather than removing it, which is why this is
            phrased as where a thing lives rather than whether you have it. */}
        <Section
          title="Tab bar"
          footer={
            <Text>
              Whatever you turn off still has a row in the menu behind the chevron, so nothing goes
              missing.
            </Text>
          }>
          {tabDestinations.filter((d) => !d.required).map((d) => (
            <Toggle
              key={d.route}
              label={d.label}
              isOn={!hiddenTabRoutes.includes(d.route)}
              onIsOnChange={() => toggleTab(d.route)}
            />
          ))}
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

        {orbsUnlocked ? (
          <Section
            title="Lab"
            footer={<Text>Loading indicators for Lucid — a scratchpad of picks for later.</Text>}>
            <NavRow
              systemImage="circle.hexagongrid.fill"
              label="Thinking Orbs"
              accent={accent}
              chevron={chevron}
              onPress={() => router.push('/orbs-demo')}
            />
          </Section>
        ) : null}

        <Section footer={<Text>{`Lucidity ${appVersion}`}</Text>}>
          <Button onPress={bumpOrbTaps} modifiers={[buttonStyle('plain')]}>
            <HStack>
              <Text modifiers={[foregroundStyle(MUTED_GRAY)]}>Version</Text>
              <Spacer />
              <Text modifiers={[foregroundStyle(MUTED_GRAY)]}>{appVersion}</Text>
            </HStack>
          </Button>
        </Section>
      </List>
    </Host>
  );
}
