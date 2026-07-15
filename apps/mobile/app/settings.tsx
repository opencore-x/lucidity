import * as React from 'react';
import { Alert, useWindowDimensions } from 'react-native';
import {
  Host,
  List,
  Section,
  Text,
  Button,
  Image,
  Picker,
  Toggle,
  ProgressView,
  VStack,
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
  textSelection,
  tag,
  pickerStyle,
  textFieldStyle,
  keyboardType,
  autocorrectionDisabled,
  textInputAutocapitalization,
  labelsHidden,
} from '@/lib/ui/modifiers';
import type { WorkspaceMode } from '@lucidity/shared';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import { useRouter } from 'expo-router';
import { findGlowVariant } from '@/components/native/glowVariants';
import { VoiceSettingsSection } from '@/components/native/VoiceSettingsSection';
import * as Clipboard from 'expo-clipboard';
import { useApiKey, useCreateApiKey, useRevokeApiKey } from '@/hooks/useApiKey';
import { useEnvStore } from '@/stores/envStore';
import { useQueryClient } from '@tanstack/react-query';
import { EditableField } from '@/components/native/EditableField';
import {
  saveApiKeyToKeychain,
  removeApiKeyFromKeychain,
  getApiKeyFromKeychain,
} from '@/lib/keychain';

const MUTED_GRAY = '#8E8E93';
const DESTRUCTIVE_RED = '#FF3B30';
const AMBER = '#F59E0B';

const API_KEY_FOOTER =
  'Connect AI assistants (Claude Desktop, Cursor) and enable ultra-fast task capture from your iPhone Lock Screen via iOS Shortcuts.';
const ENV_FOOTER =
  'Choose which backend the app talks to. Production is api.lucidity.my; Development points at a local server.';
const ROOM_FOOTER =
  'Ask Lucid’s phone↔daemon relay always uses api.lucidity.my, so chat works everywhere regardless of the environment above. Turn this on only while developing the relay code itself against a local server — the Lucid daemon on your computer must be repointed to the same server.';
const WORKSPACE_FOOTER =
  'Where Lucid codes in a repo you haven’t chosen for yet. In place continues the work you left uncommitted on your computer, on the branch you have checked out, and leaves its changes uncommitted for you to review. Worktree keeps it on its own branch, away from your files. Change any single repo from the menu under its name on the Code tab; sessions already open keep the workspace they started in.';

/**
 * An icon + label action row with a single controlled icon/text gap. The native
 * Button `systemImage` gap is inconsistent and can't tint the icon (the destructive
 * role only reddens the text), so every action row builds its own label.
 */
function ActionRow({
  systemImage,
  label,
  color,
  onPress,
}: {
  systemImage: React.ComponentProps<typeof Image>['systemName'];
  label: string;
  color: string;
  onPress: () => void;
}) {
  return (
    <Button onPress={onPress}>
      <HStack spacing={8}>
        {/* Fixed-width, trailing-aligned icon column so the icon→text gap is the
            same across rows regardless of each SF Symbol's glyph width. */}
        <Image
          systemName={systemImage}
          size={16}
          color={color}
          modifiers={[frame({ width: 20, alignment: 'trailing' })]}
        />
        <Text modifiers={[foregroundStyle(color)]}>{label}</Text>
        <Spacer />
      </HStack>
    </Button>
  );
}

/**
 * Settings — native @expo/ui grouped `List` (the iOS Settings idiom): an API Key
 * section (generate / copy / revoke, with Keychain wiring for iOS Shortcuts) and an
 * API Environment section (segmented Development/Production picker + an editable dev
 * URL). Replaces the old @rn-primitives Card/Button/Input layout. All handlers and
 * the env/cache behaviour are unchanged.
 */
export default function SettingsScreen() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const router = useRouter();
  // iOS systemBlue (adaptive) for the non-destructive action rows.
  const accent = scheme === 'dark' ? '#0A84FF' : '#007AFF';
  const { width: windowWidth } = useWindowDimensions();
  const largeScreen = useIsLargeScreen();
  // Center the grouped list into a readable column on a wide iPad; no-op on a phone (#303).
  const gutter = largeScreen ? Math.max(0, (windowWidth - READABLE_CONTENT_WIDTH) / 2) : 0;

  const { data: apiKeyData, isLoading } = useApiKey();
  const createApiKey = useCreateApiKey();
  const revokeApiKey = useRevokeApiKey();
  const [newlyCreatedKey, setNewlyCreatedKey] = React.useState<string | null>(null);
  const [isInKeychain, setIsInKeychain] = React.useState(false);

  const env = useEnvStore((s) => s.env);
  const devUrl = useEnvStore((s) => s.devUrl);
  const developerMode = useEnvStore((s) => s.developerMode);
  const roomFollowsEnv = useEnvStore((s) => s.roomFollowsEnv);
  const glowStyle = useEnvStore((s) => s.glowStyle);
  const glowIdle = useEnvStore((s) => s.glowIdle);
  const setEnv = useEnvStore((s) => s.setEnv);
  const setDevUrl = useEnvStore((s) => s.setDevUrl);
  const setDeveloperMode = useEnvStore((s) => s.setDeveloperMode);
  const setRoomFollowsEnv = useEnvStore((s) => s.setRoomFollowsEnv);
  const setGlowIdle = useEnvStore((s) => s.setGlowIdle);
  const defaultWorkspaceMode = useEnvStore((s) => s.defaultWorkspaceMode);
  const setDefaultWorkspaceMode = useEnvStore((s) => s.setDefaultWorkspaceMode);
  const queryClient = useQueryClient();

  const glowName = glowStyle === 'none' ? 'Off' : (findGlowVariant(glowStyle)?.name ?? 'Off');

  // Check whether the existing API key is in the Keychain (for Shortcuts support).
  React.useEffect(() => {
    if (apiKeyData?.exists && !newlyCreatedKey) {
      getApiKeyFromKeychain()
        .then((key) => setIsInKeychain(!!key))
        .catch((error) => {
          // Keychain access may fail if the App Group isn't provisioned yet.
          console.log('Keychain check skipped:', error.message);
          setIsInKeychain(false);
        });
    }
  }, [apiKeyData, newlyCreatedKey]);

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

  function handleGenerate() {
    if (apiKeyData?.exists) {
      Alert.alert(
        'Replace API Key',
        'This will revoke your existing key. Any MCP clients using it will stop working.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Replace', style: 'destructive', onPress: () => doGenerate() },
        ]
      );
    } else {
      doGenerate();
    }
  }

  function doGenerate() {
    createApiKey.mutate(undefined, {
      onSuccess: async (data) => {
        setNewlyCreatedKey(data.key);
        const saved = await saveApiKeyToKeychain(data.key); // for iOS Shortcuts access
        if (!saved) {
          console.warn('API key created but not saved to Keychain');
        }
      },
    });
  }

  function handleCopy() {
    if (newlyCreatedKey) {
      Clipboard.setStringAsync(newlyCreatedKey);
      Alert.alert('Copied', 'API key copied to clipboard.');
    }
  }

  function handleRevoke() {
    Alert.alert('Revoke API Key', 'Any MCP clients using this key will stop working immediately.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Revoke',
        style: 'destructive',
        onPress: () => {
          revokeApiKey.mutate(undefined, {
            onSuccess: async () => {
              setNewlyCreatedKey(null);
              await removeApiKeyFromKeychain();
            },
          });
        },
      },
    ]);
  }

  return (
    <Host style={{ flex: 1 }} colorScheme={scheme}>
      <List
        modifiers={[
          listStyle('insetGrouped'),
          scrollDismissesKeyboard('interactively'),
          padding({ horizontal: gutter }),
        ]}>
        <Section title="API Key" footer={<Text>{API_KEY_FOOTER}</Text>}>
          {isLoading ? (
            <HStack>
              <Spacer />
              <ProgressView />
              <Spacer />
            </HStack>
          ) : newlyCreatedKey ? (
            <>
              <Text modifiers={[font({ design: 'monospaced', size: 13 }), textSelection(true)]}>
                {newlyCreatedKey}
              </Text>
              <Text modifiers={[foregroundStyle(DESTRUCTIVE_RED), font({ size: 13 })]}>
                Copy this key now — you won&apos;t be able to see it again.
              </Text>
              <ActionRow
                systemImage="doc.on.doc"
                label="Copy Key"
                color={accent}
                onPress={handleCopy}
              />
              <Button label="Done" onPress={() => setNewlyCreatedKey(null)} />
            </>
          ) : apiKeyData?.exists ? (
            <>
              <VStack alignment="leading" spacing={2}>
                <Text modifiers={[font({ design: 'monospaced', size: 13 }), textSelection(true)]}>
                  {`${apiKeyData.prefix}••••••••`}
                </Text>
                <Text modifiers={[foregroundStyle(MUTED_GRAY), font({ size: 12 })]}>
                  {`Created ${apiKeyData.createdAt ? new Date(apiKeyData.createdAt).toLocaleDateString() : 'unknown'}`}
                </Text>
                {apiKeyData.lastUsedAt ? (
                  <Text modifiers={[foregroundStyle(MUTED_GRAY), font({ size: 12 })]}>
                    {`Last used ${new Date(apiKeyData.lastUsedAt).toLocaleDateString()}`}
                  </Text>
                ) : null}
              </VStack>
              {!isInKeychain ? (
                <Text modifiers={[foregroundStyle(AMBER), font({ size: 12 })]}>
                  💡 Regenerate this key to enable iOS Shortcuts support
                </Text>
              ) : null}
              <ActionRow
                systemImage="key.fill"
                label={isInKeychain ? 'Regenerate' : 'Enable Shortcuts'}
                color={accent}
                onPress={handleGenerate}
              />
              <ActionRow
                systemImage="trash"
                label="Revoke"
                color={DESTRUCTIVE_RED}
                onPress={handleRevoke}
              />
            </>
          ) : (
            <>
              <Text modifiers={[foregroundStyle(MUTED_GRAY), font({ size: 13 })]}>
                No API key yet. Generate one to connect MCP clients.
              </Text>
              <ActionRow
                systemImage="key.fill"
                label={createApiKey.isPending ? 'Generating…' : 'Generate API Key'}
                color={accent}
                onPress={handleGenerate}
              />
            </>
          )}
        </Section>

        <Section
          title="Lucid Daemon"
          footer={
            <Text>
              Model, effort, briefing schedule, delivery, and capabilities for the Lucid daemon
              running on your computer.
            </Text>
          }>
          <ActionRow
            systemImage="gearshape.2.fill"
            label="Daemon Settings"
            color={accent}
            onPress={() => router.push('/lucid-daemon')}
          />
        </Section>

        <Section title="Lucid Coding" footer={<Text>{WORKSPACE_FOOTER}</Text>}>
          <Picker
            selection={defaultWorkspaceMode}
            onSelectionChange={(v) => setDefaultWorkspaceMode(v as WorkspaceMode)}
            modifiers={[pickerStyle('segmented')]}>
            <Text modifiers={[tag('worktree')]}>Worktree</Text>
            <Text modifiers={[tag('in-place')]}>In place</Text>
          </Picker>
        </Section>

        <Section
          title="Chat Glow"
          footer={
            <Text>
              The ambient glow behind the Ask Lucid chat. Subtle styles keep a faint glow between
              messages; others appear only while Lucid is thinking. Tap the style to preview and
              choose.
            </Text>
          }>
          <ActionRow
            systemImage="sparkles"
            label={`Style: ${glowName}`}
            color={accent}
            onPress={() => router.push('/glow-gallery')}
          />
          <HStack>
            <Text>Show while idle</Text>
            <Spacer />
            <Toggle isOn={glowIdle} onIsOnChange={setGlowIdle} modifiers={[labelsHidden()]} />
          </HStack>
        </Section>

        <VoiceSettingsSection accent={accent} />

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
      </List>
    </Host>
  );
}
