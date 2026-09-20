import * as React from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { Stack, useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  History,
  Laptop,
  MessageCircle,
  Plus,
  RefreshCw,
  Settings2,
  Smartphone,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react-native';
import type { ComputerProvider, ProviderHealth } from '@lucidity/shared';
import { apiFetch } from '@/api/client';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useApiNetworkStore } from '@/stores/apiNetworkStore';
import { useNavPrefsStore } from '@/stores/navPrefsStore';
import { useComputerStore, useComputerAvailability } from '@/stores/computerStore';
import { useDaemonConfigStore } from '@/stores/daemonConfigStore';
import { useModelSheetStore } from '@/stores/modelSheetStore';
import { getSharedRoomClient } from '@/lib/roomClient';
import { READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import { ComputerSpeechSettings } from './ComputerSpeechSettings';

function providerSummary(health: ProviderHealth) {
  if (health.auth === 'login_required' || health.problem === 'login')
    return {
      label: 'Sign in needed',
      attention: true,
      detail: 'Sign in on your computer, then check again.',
    };
  if (health.allowance === 'exhausted' || health.problem === 'allowance')
    return {
      label: 'Limit reached',
      attention: true,
      detail: 'Check your subscription limits. Try again after they reset.',
    };
  if (health.problem === 'unavailable')
    return {
      label: 'Unavailable',
      attention: true,
      detail: 'Open the provider on your computer to resolve the problem, then check again.',
    };
  if (health.auth === 'checking') return { label: 'Checking…', attention: false, detail: null };
  if (health.auth === 'authenticated')
    return { label: 'Signed in', attention: false, detail: null };
  return {
    label: 'Not checked',
    attention: false,
    detail: 'Check the provider to confirm sign-in.',
  };
}

/** Shared RN screen: setup and health are equally reachable on iOS and Android. */
export function ComputerConnectionScreen({ settings = false }: { settings?: boolean }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  const c = {
    bg: dark ? '#09090B' : '#F5F5F8',
    surface: dark ? '#18181C' : '#FFFFFF',
    border: dark ? '#29292F' : '#E5E5EC',
    text: dark ? '#F8F6EF' : '#202124',
    muted: dark ? '#A1A1AC' : '#626270',
    accent: dark ? '#B6A1FF' : '#6541C1',
    tint: dark ? '#29213F' : '#F0EAFE',
    good: dark ? '#83D8AC' : '#24734A',
    goodBg: dark ? '#183128' : '#E6F5ED',
    warning: dark ? '#F0C17A' : '#946014',
    warningBg: dark ? '#342A1D' : '#FFF3DD',
  };
  const presence = useComputerStore((s) => s.presence);
  const status = useComputerStore((s) => s.status);
  const apiStatus = useApiNetworkStore((s) => s.status);
  const availability = useComputerAvailability();
  const configAvailability = useComputerAvailability('getConfig');
  const modelAvailability = useComputerAvailability('models');
  const config = useDaemonConfigStore((s) => s.config);
  const [checking, setChecking] = React.useState<ComputerProvider | null>(null);
  const [showSetup, setShowSetup] = React.useState(false);
  const [showDetails, setShowDetails] = React.useState(false);
  const [retrying, setRetrying] = React.useState(false);

  React.useEffect(() => {
    if (configAvailability.canSend) useDaemonConfigStore.getState().hydrate();
  }, [configAvailability.canSend]);

  React.useEffect(() => {
    const controller = new AbortController();
    void apiFetch('/api/users/me', { signal: controller.signal }).catch(() => {});
    return () => controller.abort();
  }, []);

  // Existing API-key setups also count; older relays may only send machine/presence.
  const hasComputer = Boolean(presence?.computer || presence?.machine || presence?.daemonConnected);
  const neverPaired = presence?.computer === null && !presence.daemonConnected;
  const connected = status === 'open' && Boolean(presence?.daemonConnected);
  const connectionPending = status === 'idle' || status === 'connecting';
  const phoneOnline = apiStatus === 'online' && status === 'open';
  const phoneOffline = apiStatus === 'offline' || (status !== 'open' && !connectionPending);
  const machine = presence?.computer?.name ?? presence?.machine ?? 'Your computer';
  const connectionLabel = connected
    ? 'Connected'
    : connectionPending
      ? 'Checking…'
      : status !== 'open'
        ? 'Connection unavailable'
        : hasComputer
          ? 'Offline'
          : 'Not connected';
  const close = React.useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/(dashboard)');
  }, [router]);
  const enterApp = () => {
    useNavPrefsStore.getState().completeOnboarding();
    router.replace('/(tabs)/(dashboard)');
  };
  const refreshProvider = async (provider: ComputerProvider) => {
    if (checking) return;
    if (!modelAvailability.canSend) {
      Alert.alert(modelAvailability.title, modelAvailability.detail);
      return;
    }
    setChecking(provider);
    try {
      const client = getSharedRoomClient();
      if (!client) throw new Error('Connection unavailable');
      await client.listModels(provider);
    } catch {
      Alert.alert('Couldn’t check sign-in', 'Check the connection to your computer and try again.');
    } finally {
      setChecking(null);
    }
  };
  const retryConnection = async () => {
    if (retrying) return;
    setRetrying(true);
    getSharedRoomClient()?.reconnect();
    try {
      await apiFetch('/api/users/me');
    } catch {
      // The API network store renders the failure without replacing saved computer status.
    } finally {
      setRetrying(false);
    }
  };
  const card = {
    backgroundColor: c.surface,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: c.border,
  };
  const mutedText = { color: c.muted, fontSize: 14, lineHeight: 20 };
  const pill = (label: string, good = false, attention = false) => (
    <View
      style={{
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 20,
        backgroundColor: good ? c.goodBg : attention ? c.warningBg : c.border,
      }}>
      {good ? <Check size={12} color={c.good} strokeWidth={2.5} /> : null}
      <Text
        style={{
          color: good ? c.good : attention ? c.warning : c.muted,
          fontSize: 12,
          fontWeight: '600',
        }}>
        {label}
      </Text>
    </View>
  );
  const row = (label: string, icon: React.ReactNode, onPress: () => void, detail?: string) => (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 56,
        paddingHorizontal: 16,
        paddingVertical: 14,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        opacity: pressed ? 0.6 : 1,
      })}>
      {icon}
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ color: c.text, fontSize: 16 }}>{label}</Text>
        {detail ? <Text style={mutedText}>{detail}</Text> : null}
      </View>
      <ChevronRight size={17} color={c.muted} />
    </Pressable>
  );
  const separator = <View style={{ height: 1, backgroundColor: c.border, marginHorizontal: 16 }} />;
  const defaults = presence?.runtime?.defaults;
  const chatProvider = config?.chatProvider ?? defaults?.chat;
  const codeProvider = config?.codeProvider ?? defaults?.code;
  const unknownAllowance = Object.values(presence?.runtime?.providers ?? {}).some(
    (health) => health.auth === 'authenticated' && health.allowance === 'unknown'
  );

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={{
        padding: 20,
        paddingBottom: insets.bottom + 28,
        gap: 24,
        maxWidth: READABLE_CONTENT_WIDTH,
        width: '100%',
        alignSelf: 'center',
      }}>
      <Stack.Screen
        options={{
          title: settings ? 'Computer settings' : 'Your computer',
          headerLargeTitle: false,
          headerBackButtonDisplayMode: 'minimal',
          headerRight: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close computer screen"
              onPress={close}
              hitSlop={4}
              style={({ pressed }) => ({
                width: 44,
                height: 44,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: pressed ? 0.5 : 1,
              })}>
              <X size={21} color={c.text} />
            </Pressable>
          ),
        }}
      />

      <View style={{ ...card, padding: 20, gap: 18 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
          <View
            style={{
              width: 64,
              height: 64,
              borderRadius: 20,
              backgroundColor: c.tint,
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <Laptop size={32} color={c.accent} strokeWidth={1.5} />
          </View>
          <View style={{ flex: 1, gap: 9 }}>
            <Text selectable style={{ color: c.text, fontSize: 23, fontWeight: '600' }}>
              {hasComputer ? machine : neverPaired ? 'Bring your AI along' : 'Your computer'}
            </Text>
            {!neverPaired ? (
              pill(connectionLabel, connected, phoneOffline || (status === 'open' && !connected))
            ) : (
              <Text style={mutedText}>A computer is optional</Text>
            )}
          </View>
        </View>
        <Text selectable style={{ ...mutedText, fontSize: 15, lineHeight: 22 }}>
          {neverPaired
            ? 'Add AI chat, coding, and access to your local workspaces. Tasks and projects work without a computer.'
            : connectionPending
              ? 'Checking your computer’s connection…'
              : availability.canSend
                ? 'Your computer is linked. Pick up a conversation whenever you’re ready.'
                : availability.state === 'offline'
                  ? 'Open Lucidity on your computer to reconnect. Your conversations and drafts are saved.'
                  : availability.detail}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={
            neverPaired ? enterApp : availability.canSend ? () => router.push('/ask-lucid') : close
          }
          style={({ pressed }) => ({
            backgroundColor: c.accent,
            borderRadius: 14,
            minHeight: 48,
            padding: 13,
            flexDirection: 'row',
            justifyContent: 'center',
            alignItems: 'center',
            gap: 8,
            opacity: pressed ? 0.8 : 1,
          })}>
          <Text style={{ color: dark ? '#191127' : '#FFFFFF', fontSize: 16, fontWeight: '600' }}>
            {neverPaired
              ? 'Continue without a computer'
              : availability.canSend
                ? 'Open chat'
                : 'Back to Lucidity'}
          </Text>
          {availability.canSend ? (
            <ArrowUpRight size={18} color={dark ? '#191127' : '#FFFFFF'} />
          ) : null}
        </Pressable>
      </View>

      {presence?.runtime ? (
        <View style={{ gap: 12 }}>
          <Text style={{ color: c.text, fontSize: 18, fontWeight: '600' }}>AI providers</Text>
          {!connected ? (
            <Text style={mutedText}>Last reported by your computer. Reconnect to refresh.</Text>
          ) : null}
          <View style={card}>
            {(['claude', 'codex'] as const).map((provider, index) => {
              const health = presence.runtime!.providers[provider];
              const label = provider === 'claude' ? 'Claude' : 'Codex';
              const summary = providerSummary(health);
              const roles = [
                chatProvider === provider ? 'Chat' : null,
                codeProvider === provider ? 'Coding' : null,
              ].filter(Boolean);
              return (
                <React.Fragment key={provider}>
                  {index > 0 ? separator : null}
                  <View style={{ padding: 16, gap: 10 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <View
                        style={{
                          width: 40,
                          height: 40,
                          borderRadius: 13,
                          backgroundColor: c.bg,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}>
                        {provider === 'claude' ? (
                          <Sparkles size={21} color={dark ? '#E5B396' : '#9D5230'} />
                        ) : (
                          <Terminal size={21} color={c.text} />
                        )}
                      </View>
                      <View style={{ flex: 1, gap: 3 }}>
                        <Text style={{ color: c.text, fontSize: 17, fontWeight: '600' }}>
                          {label}
                        </Text>
                        <Text style={mutedText}>
                          {roles.length ? `${roles.join(' & ')} default` : 'Available provider'}
                        </Text>
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Check ${label} sign-in`}
                        accessibilityState={{
                          disabled: !modelAvailability.canSend || checking !== null,
                          busy: checking === provider,
                        }}
                        disabled={!modelAvailability.canSend || checking !== null}
                        onPress={() => {
                          void refreshProvider(provider);
                        }}
                        style={({ pressed }) => ({
                          width: 44,
                          height: 44,
                          alignItems: 'center',
                          justifyContent: 'center',
                          opacity: !modelAvailability.canSend ? 0.35 : pressed ? 0.5 : 1,
                        })}>
                        {checking === provider ? (
                          <ActivityIndicator color={c.accent} />
                        ) : (
                          <RefreshCw size={18} color={c.muted} />
                        )}
                      </Pressable>
                    </View>
                    <View style={{ marginLeft: 52, gap: 8 }}>
                      {pill(
                        summary.label,
                        connected && summary.label === 'Signed in',
                        summary.attention
                      )}
                      {summary.detail ? (
                        <Text selectable style={mutedText}>
                          {summary.detail}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                </React.Fragment>
              );
            })}
          </View>
          <Text style={{ ...mutedText, paddingHorizontal: 4, fontSize: 12, lineHeight: 18 }}>
            Uses your provider subscriptions.
            {unknownAllowance
              ? ' Remaining usage limits aren’t reported here.'
              : ' Usage limits can change.'}
          </Text>
          <View style={card}>
            {row('Chat model & effort', <MessageCircle size={20} color={c.accent} />, () =>
              useModelSheetStore.getState().open('chat')
            )}
            {separator}
            {row('Coding model & effort', <Code2 size={20} color={c.accent} />, () =>
              useModelSheetStore.getState().open('code')
            )}
          </View>
          <Text style={{ ...mutedText, paddingHorizontal: 4, fontSize: 12, lineHeight: 18 }}>
            Existing conversations keep their provider. Providers and billing never switch
            automatically.
          </Text>
          {settings ? <ComputerSpeechSettings /> : null}
        </View>
      ) : null}

      {presence?.readOnly ? (
        <View style={card}>
          {row(
            'Use on this phone',
            <Smartphone size={20} color={c.accent} />,
            () => getSharedRoomClient()?.useHere(),
            'Another device currently controls AI requests.'
          )}
        </View>
      ) : null}

      <View style={card}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: showDetails }}
          onPress={() => setShowDetails(!showDetails)}
          style={({ pressed }) => ({
            minHeight: 64,
            padding: 16,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            opacity: pressed ? 0.6 : 1,
          })}>
          <Smartphone size={20} color={c.muted} />
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={{ color: c.text, fontSize: 16 }}>Connection details</Text>
            <Text
              style={{
                ...mutedText,
                color: phoneOnline ? c.good : phoneOffline ? c.warning : c.muted,
              }}>
              {phoneOnline
                ? 'Phone connected'
                : phoneOffline
                  ? 'Check your connection'
                  : 'Checking connection…'}
            </Text>
          </View>
          {showDetails ? (
            <ChevronDown size={18} color={c.muted} />
          ) : (
            <ChevronRight size={18} color={c.muted} />
          )}
        </Pressable>
        {showDetails || phoneOffline ? (
          <View style={{ paddingHorizontal: 16, paddingBottom: 16, gap: 10 }}>
            <Text selectable style={mutedText}>
              Account services ·{' '}
              {apiStatus === 'online'
                ? 'Connected'
                : apiStatus === 'offline'
                  ? 'Unavailable'
                  : 'Checking…'}
            </Text>
            <Text selectable style={mutedText}>
              AI connection ·{' '}
              {status === 'open' ? 'Connected' : connectionPending ? 'Checking…' : 'Unavailable'}
            </Text>
            {presence?.computer ? (
              <Text selectable style={mutedText}>
                Computer last seen {new Date(presence.computer.lastSeenAt).toLocaleString()}
                {!connected ? ' · saved status' : ''}
              </Text>
            ) : null}
            {phoneOffline ? (
              <Text style={mutedText}>Check your phone’s network connection, then try again.</Text>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: retrying, busy: retrying }}
              disabled={retrying}
              onPress={() => {
                void retryConnection();
              }}
              style={{ minHeight: 44, justifyContent: 'center' }}>
              <Text style={{ color: c.accent, fontSize: 15, fontWeight: '600' }}>
                {retrying ? 'Checking…' : 'Retry connection'}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      <View style={card}>
        {row('Conversations & drafts', <History size={20} color={c.muted} />, () =>
          router.push('/ask-lucid')
        )}
        {separator}
        {row('Automations', <History size={20} color={c.muted} />, () => router.push('/automations' as Href))}
        {!settings && configAvailability.canSend ? (
          <>
            {separator}
            {row('Computer settings', <Settings2 size={20} color={c.muted} />, () =>
              router.push('/lucid-daemon')
            )}
          </>
        ) : null}
        {!neverPaired ? (
          <>
            {separator}
            {row(
              showSetup
                ? 'Hide setup instructions'
                : hasComputer
                  ? 'Connect another computer'
                  : 'Connect a computer',
              <Plus size={20} color={c.muted} />,
              () => setShowSetup(!showSetup)
            )}
          </>
        ) : null}
      </View>

      {(neverPaired || showSetup) && (
        <View style={{ ...card, padding: 20, gap: 16 }}>
          <Text style={{ color: c.text, fontSize: 18, fontWeight: '600' }}>
            Connect your computer
          </Text>
          <Text style={mutedText}>
            Install Lucidity on your computer, connect this account, and sign in to Claude or Codex.
            Choose which workspaces it can access.
          </Text>
          <Text
            selectable
            style={{
              color: c.text,
              fontFamily: 'monospace',
              fontSize: 13,
              lineHeight: 22,
              padding: 14,
              backgroundColor: c.bg,
              borderRadius: 12,
            }}>
            {'npm install -g @opencorelabs/lucidity\nlucidity --help'}
          </Text>
          <Text style={mutedText}>
            Requires Node.js 22 or newer. Keep Lucidity running on your computer for AI work.
          </Text>
          {row('Open setup guide', <ArrowUpRight size={20} color={c.accent} />, () => {
            void Linking.openURL(
              'https://github.com/opencore-x/lucidity/blob/main/apps/daemon/README.md'
            ).catch(() =>
              Alert.alert('Couldn’t open the guide', 'Try again when your phone is online.')
            );
          })}
          {row('Account API key', <Settings2 size={20} color={c.accent} />, () =>
            router.push('/api-key')
          )}
        </View>
      )}
    </ScrollView>
  );
}
