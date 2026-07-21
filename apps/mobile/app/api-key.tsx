import * as React from 'react';
import { Alert, useWindowDimensions } from 'react-native';
import {
  Host,
  List,
  Section,
  Text,
  Button,
  Image,
  ProgressView,
  VStack,
  HStack,
  Spacer,
} from '@expo/ui/swift-ui';
import {
  padding,
  listStyle,
  frame,
  font,
  foregroundStyle,
  textSelection,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import * as Clipboard from 'expo-clipboard';
import { useApiKey, useCreateApiKey, useRevokeApiKey } from '@/hooks/useApiKey';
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
 * API Key — generate / copy / revoke the personal key that authenticates MCP clients
 * and iOS Shortcuts, with Keychain wiring so Shortcuts can read it. Split out of the
 * main Settings list (#nav-first) into its own drill-in screen.
 */
export default function ApiKeyScreen() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const accent = scheme === 'dark' ? '#0A84FF' : '#007AFF';
  const { width: windowWidth } = useWindowDimensions();
  const largeScreen = useIsLargeScreen();
  const gutter = largeScreen ? Math.max(0, (windowWidth - READABLE_CONTENT_WIDTH) / 2) : 0;

  const { data: apiKeyData, isLoading } = useApiKey();
  const createApiKey = useCreateApiKey();
  const revokeApiKey = useRevokeApiKey();
  const [newlyCreatedKey, setNewlyCreatedKey] = React.useState<string | null>(null);
  const [isInKeychain, setIsInKeychain] = React.useState(false);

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
      <List modifiers={[listStyle('insetGrouped'), padding({ horizontal: gutter })]}>
        <Section footer={<Text>{API_KEY_FOOTER}</Text>}>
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
      </List>
    </Host>
  );
}
