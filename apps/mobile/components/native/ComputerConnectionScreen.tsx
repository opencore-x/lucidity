import { useApiNetworkStore } from '@/stores/apiNetworkStore';
import { apiFetch } from '@/api/client';
import { useNavPrefsStore } from '@/stores/navPrefsStore';
import * as React from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useComputerStore, useComputerAvailability } from '@/stores/computerStore';
import { useDaemonConfigStore } from '@/stores/daemonConfigStore';
import { useModelSheetStore } from '@/stores/modelSheetStore';
import { getSharedRoomClient } from '@/lib/roomClient';

/** Shared RN screen: setup and health are equally reachable on iOS and Android. */
export function ComputerConnectionScreen({ settings = false }: { settings?: boolean }) {
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  const color = dark ? '#F5F5F5' : '#202124';
  const muted = dark ? '#B6B6BE' : '#5F6368';
  const accent = dark ? '#90BFFF' : '#005DC0';
  const insets = useSafeAreaInsets();
  const presence = useComputerStore((s) => s.presence);
  const status = useComputerStore((s) => s.status);
  const apiStatus = useApiNetworkStore((s) => s.status);
  React.useEffect(() => {
    const controller = new AbortController();
    void apiFetch('/api/users/me', { signal: controller.signal }).catch(() => {});
    return () => controller.abort();
  }, []);
  const availability = useComputerAvailability();
  const configAvailability = useComputerAvailability('getConfig');
  const modelAvailability = useComputerAvailability('models');
  const config = useDaemonConfigStore((s) => s.config);
  const [checking, setChecking] = React.useState<string | null>(null);
  const [showSetup, setShowSetup] = React.useState(false);
  // Existing API-key setups also count; older relays may only send machine/presence.
  const hasComputer = Boolean(presence?.computer || presence?.machine || presence?.daemonConnected);
  const connected = status === 'open' && presence?.daemonConnected;
  const button = (label: string, onPress: () => void, disabled = false) => (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{ paddingVertical: 12, opacity: disabled ? 0.45 : 1 }}>
      <Text style={{ color: accent, fontSize: 16 }}>{label}</Text>
    </Pressable>
  );
  const refreshProvider = async (provider: 'claude' | 'codex') => {
    if (!modelAvailability.canSend) {
      Alert.alert(modelAvailability.title, modelAvailability.detail);
      return;
    }
    setChecking(provider);
    try {
      await getSharedRoomClient()?.listModels(provider);
    } catch {
      /* structured provider health is shown below */
    } finally {
      setChecking(null);
    }
  };
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={{ flex: 1, backgroundColor: dark ? '#161618' : '#F7F7FA' }}
      contentContainerStyle={{
        padding: 24,
        paddingBottom: insets.bottom + 28,
        gap: 18,
        maxWidth: 760,
        width: '100%',
        alignSelf: 'center',
      }}>
      <Stack.Screen
        options={{
          title: settings
            ? 'Computer settings'
            : hasComputer
              ? 'Your computer'
              : 'Connect a computer',
          headerLargeTitle: false,
        }}
      />
      <Text selectable style={{ color, fontSize: 20, fontWeight: '600' }}>
        {connected
          ? 'Your computer is connected'
          : hasComputer
            ? 'Your computer'
            : 'Your computer is optional'}
      </Text>
      <Text selectable style={{ color: muted, fontSize: 16, lineHeight: 23 }}>
        {hasComputer
          ? 'Your existing computer setup is recognized. Check its connection and AI provider status below. You do not need to set it up again.'
          : 'Use tasks, projects, collaboration, and journal storage through Lucidity now. Connect a computer to add AI conversations, local workspace access, coding, and scheduled agent work. Core editing needs a connection to the hosted API.'}
      </Text>
      {!hasComputer &&
        !settings &&
        button('Use Lucidity now', () => {
          useNavPrefsStore.getState().completeOnboarding();
          router.replace('/(tabs)/(dashboard)');
        })}
      <View style={{ gap: 8 }}>
        <Text selectable style={{ color, fontSize: 17, fontWeight: '600' }}>
          Phone connection
        </Text>
        <Text selectable style={{ color: muted }}>
          Hosted API:{' '}
          {apiStatus === 'online'
            ? 'reachable'
            : apiStatus === 'offline'
              ? 'unreachable — check your phone’s network connection'
              : 'checking'}
        </Text>
        <Text selectable style={{ color: muted }}>
          {status === 'open'
            ? 'Connected to Lucidity’s hosted relay'
            : status === 'idle'
              ? 'Checking Lucidity…'
              : 'Cannot reach Lucidity’s hosted relay. Check your phone’s network connection.'}
        </Text>
        {status !== 'open' || apiStatus !== 'online'
          ? button('Retry connection', () => {
              getSharedRoomClient()?.reconnect();
              void apiFetch('/api/users/me').catch(() => {});
            })
          : null}
      </View>
      <View style={{ gap: 8 }}>
        <Text selectable style={{ color, fontSize: 17, fontWeight: '600' }}>
          {presence?.computer?.name ??
            presence?.machine ??
            (presence?.daemonConnected
              ? 'Connected computer'
              : presence?.computer === null
                ? 'No computer connected yet'
                : 'Computer status unknown')}
        </Text>
        {presence?.computer ? (
          <Text selectable style={{ color: muted }}>
            Last seen {new Date(presence.computer.lastSeenAt).toLocaleString()}
            {status !== 'open' ? ' · saved status' : ''}
          </Text>
        ) : null}
        <Text selectable style={{ color }}>
          {availability.title}
        </Text>
        <Text selectable style={{ color: muted }}>
          {availability.detail}
        </Text>
      </View>
      {presence?.runtime ? (
        <View style={{ gap: 10 }}>
          <Text style={{ color, fontSize: 17, fontWeight: '600' }}>Providers</Text>
          {(['claude', 'codex'] as const).map((provider) => {
            const health = presence.runtime!.providers[provider];
            const label = provider === 'claude' ? 'Claude' : 'Codex';
            return (
              <View key={provider} style={{ gap: 4 }}>
                <Text selectable style={{ color, fontWeight: '600' }}>
                  {label}
                  {config?.chatProvider === provider ? ' · Chat default' : ''}
                  {config?.codeProvider === provider ? ' · Coding default' : ''}
                </Text>
                <Text selectable style={{ color: muted }}>
                  {status !== 'open' || !presence.daemonConnected ? 'Last reported: ' : ''}
                  {health.auth === 'authenticated'
                    ? 'Subscription sign-in checked'
                    : health.auth === 'login_required'
                      ? 'Sign in required'
                      : health.auth === 'checking'
                        ? 'Checking sign-in…'
                        : 'Sign-in unknown'}
                  .{' '}
                  {health.allowance === 'exhausted'
                    ? 'Allowance exhausted. Check your subscription limits and retry after they reset.'
                    : health.allowance === 'available'
                      ? 'A recent inference succeeded; limits can change.'
                      : 'Remaining inference allowance is unknown.'}
                </Text>
                {health.problem === 'login' ? (
                  <Text selectable style={{ color: muted }}>
                    Sign in to {label} on this computer using{' '}
                    {provider === 'codex' ? 'codex login' : 'Claude Code'}, then retry the check.
                  </Text>
                ) : null}
                {health.problem === 'unavailable' ? (
                  <Text selectable style={{ color: muted }}>
                    The provider could not be checked. Open it on your computer to resolve the
                    problem, then retry.
                  </Text>
                ) : null}
                {checking === provider ? (
                  <ActivityIndicator />
                ) : (
                  button(
                    `Retry ${label} check`,
                    () => {
                      void refreshProvider(provider);
                    },
                    !modelAvailability.canSend
                  )
                )}
              </View>
            );
          })}
          {button('Chat provider, model & effort', () =>
            useModelSheetStore.getState().open('chat')
          )}
          {button('Coding provider, model & effort', () =>
            useModelSheetStore.getState().open('code')
          )}
          <Text selectable style={{ color: muted }}>
            Existing conversations keep their provider. Lucidity does not switch providers or use
            API-key billing automatically.
          </Text>
        </View>
      ) : null}
      {presence?.readOnly ? button('Use here', () => getSharedRoomClient()?.useHere()) : null}
      {button('Conversation history & editable draft', () => router.push('/ask-lucid'))}
      {!settings && configAvailability.canSend
        ? button('Computer settings', () => router.push('/lucid-daemon'))
        : null}
      {hasComputer &&
        button(showSetup ? 'Hide setup instructions' : 'Set up another computer', () =>
          setShowSetup(!showSetup)
        )}
      {(!hasComputer || showSetup) && (
        <>
          <Text selectable style={{ color, fontSize: 17, fontWeight: '600' }}>
            {hasComputer ? 'Set up another computer' : 'Connect your computer'}
          </Text>
          <Text selectable style={{ color: muted, lineHeight: 22 }}>
            Set up the Lucidity background service on your computer with this account’s API key.
            Sign in to Claude or Codex there, choose a provider, and grant only the workspaces you
            want it to use. Keep the service running for AI work. The published CLI requires Node.js
            22 or newer. Releases with this connection experience advertise their supported
            features; older releases may need an update.
          </Text>
          <Text selectable style={{ color, fontFamily: 'monospace' }}>
            {'npm install -g @opencorelabs/lucidity\nlucidity --help'}
          </Text>
          {button('Open computer setup guide', () => {
            void Linking.openURL(
              'https://github.com/opencore-x/lucidity/blob/main/apps/daemon/README.md'
            );
          })}
          {button('Account API key', () => router.push('/api-key'))}
        </>
      )}
    </ScrollView>
  );
}
