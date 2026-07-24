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
  Picker,
  Toggle,
  HStack,
  Spacer,
} from '@expo/ui/swift-ui';
import {
  padding,
  listStyle,
  scrollDismissesKeyboard,
  frame,
  font,
  foregroundStyle,
  tag,
  pickerStyle,
  textFieldStyle,
  keyboardType,
  autocorrectionDisabled,
  textInputAutocapitalization,
  labelsHidden,
  buttonStyle,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import { useRouter } from 'expo-router';
import { useEnvStore } from '@/stores/envStore';
import { useQueryClient } from '@tanstack/react-query';
import { EditableField } from '@/components/native/EditableField';

const MUTED_GRAY = '#8E8E93';

const API_KEY_FOOTER =
  'Connect AI assistants (Claude Desktop, Cursor) and enable ultra-fast task capture from your iPhone Lock Screen via iOS Shortcuts.';
const ENV_FOOTER =
  'Choose which backend the app talks to. Production is api.lucidity.my; Development points at a local server.';
const ROOM_FOOTER =
  'Ask Lucid’s phone↔daemon relay always uses api.lucidity.my, so chat works everywhere regardless of the environment above. Turn this on only while developing the relay code itself against a local server — the Lucid daemon on your computer must be repointed to the same server.';

/**
 * A grouped-list navigation row: a tinted leading icon in a fixed-width column, a
 * primary-colored label, and a trailing chevron. `plain` button style so the label
 * stays primary text — a default Button would tint the whole row with the accent.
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
      <HStack spacing={12}>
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
 * Settings — a nav-first native grouped `List` (the iOS Settings idiom). Everyday
 * config lives behind drill-in rows (Voice, Daemon, API Key); Developer Mode reveals
 * the backend/relay plumbing. Heavy config moved out into its own screens so each
 * screen stays simple and internally consistent.
 */
export default function SettingsScreen() {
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

  const env = useEnvStore((s) => s.env);
  const devUrl = useEnvStore((s) => s.devUrl);
  const developerMode = useEnvStore((s) => s.developerMode);
  const roomFollowsEnv = useEnvStore((s) => s.roomFollowsEnv);
  const orbsUnlocked = useEnvStore((s) => s.orbsUnlocked);
  const setEnv = useEnvStore((s) => s.setEnv);
  const setDevUrl = useEnvStore((s) => s.setDevUrl);
  const setDeveloperMode = useEnvStore((s) => s.setDeveloperMode);
  const setOrbsUnlocked = useEnvStore((s) => s.setOrbsUnlocked);
  const setRoomFollowsEnv = useEnvStore((s) => s.setRoomFollowsEnv);
  const queryClient = useQueryClient();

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

  function switchEnv(next: 'production' | 'development') {
    if (next === env) return;
    setEnv(next);
    queryClient.clear(); // drop cached data so it refetches from the new backend
  }

  function commitDevUrl(value: string) {
    if (value && value !== devUrl) {
      setDevUrl(value);
      queryClient.clear();
    }
  }

  return (
    <Host style={{ flex: 1 }} colorScheme={scheme}>
      <List
        modifiers={[
          listStyle('insetGrouped'),
          scrollDismissesKeyboard('interactively'),
          padding({ horizontal: gutter }),
        ]}>
        <Section title="Lucid">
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

        <Section title="Access" footer={<Text>{API_KEY_FOOTER}</Text>}>
          <NavRow
            systemImage="key.fill"
            label="API Key"
            accent={accent}
            chevron={chevron}
            onPress={() => router.push('/api-key')}
          />
        </Section>

        <Section
          footer={
            <Text>Show developer options, like switching which backend the app talks to.</Text>
          }>
          <HStack>
            <Text>Developer Mode</Text>
            <Spacer />
            <Toggle
              isOn={developerMode}
              onIsOnChange={setDeveloperMode}
              modifiers={[labelsHidden()]}
            />
          </HStack>
        </Section>

        {developerMode ? (
          <Section title="API Environment" footer={<Text>{ENV_FOOTER}</Text>}>
            <Picker
              selection={env}
              onSelectionChange={(v) => switchEnv(v as 'production' | 'development')}
              modifiers={[pickerStyle('segmented')]}>
              <Text modifiers={[tag('development')]}>Development</Text>
              <Text modifiers={[tag('production')]}>Production</Text>
            </Picker>

            {env === 'development' ? (
              <EditableField
                value={devUrl}
                onCommit={commitDevUrl}
                placeholder="http://localhost:3001"
                modifiers={[
                  textFieldStyle('roundedBorder'),
                  keyboardType('url'),
                  autocorrectionDisabled(true),
                  textInputAutocapitalization('never'),
                ]}
              />
            ) : (
              <Text modifiers={[foregroundStyle(MUTED_GRAY), font({ size: 13 })]}>
                Currently using https://api.lucidity.my
              </Text>
            )}
          </Section>
        ) : null}

        {developerMode ? (
          <Section title="Lucid Room" footer={<Text>{ROOM_FOOTER}</Text>}>
            <HStack>
              <Text>Room follows environment</Text>
              <Spacer />
              <Toggle
                isOn={roomFollowsEnv}
                onIsOnChange={setRoomFollowsEnv}
                modifiers={[labelsHidden()]}
              />
            </HStack>
          </Section>
        ) : null}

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
