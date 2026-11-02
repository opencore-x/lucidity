import * as React from 'react';
import { Alert, Linking } from 'react-native';
import { useRouter } from 'expo-router';
import type { ComputerProvider, ProviderHealth, ProviderRole } from '@lucidity/shared';
import { apiFetch } from '@/api/client';
import { useApiNetworkStore } from '@/stores/apiNetworkStore';
import { useNavPrefsStore } from '@/stores/navPrefsStore';
import { useComputerStore, useComputerAvailability } from '@/stores/computerStore';
import { useDaemonConfigStore } from '@/stores/daemonConfigStore';
import { getSharedRoomClient } from '@/lib/roomClient';

/**
 * State, copy and actions behind the computer screen, in a module with no platform twin.
 *
 * `ComputerConnectionScreen.android.tsx` cannot import `./ComputerConnectionScreen`: Metro resolves
 * the platform extension first, so the specifier comes back to the twin itself. Both screens read
 * from here instead, which also keeps them saying the same thing about the same connection.
 */

export const PROVIDERS = ['claude', 'codex'] as const;

export function providerLabel(provider: ComputerProvider): string {
  return provider === 'claude' ? 'Claude' : 'Codex';
}

export function providerSummary(health: ProviderHealth) {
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

export function roleValue(role: ProviderRole) {
  if (!role.provider) return 'Set per automation';
  const label = providerLabel(role.provider);
  if (!role.fallback) return label;
  const from = providerLabel(role.fallback.from);
  return `${label}, ${from} ${role.fallback.reason === 'login' ? 'signed out' : 'out of quota'}`;
}

export const SETUP_INTRO =
  'Install Lucidity on your computer, connect this account, and sign in to Claude or Codex. Choose which workspaces it can access.';
export const SETUP_COMMAND = 'npm install -g @opencorelabs/lucidity\nlucidity --help';
export const SETUP_REQUIREMENTS =
  'Requires Node.js 22 or newer. Keep Lucidity running on your computer for AI work.';
export const MODELS_FOOTER =
  'Existing conversations keep their provider. Chat and coding never switch provider automatically.';
export const FALLBACK_LABEL = 'Switch if one is unavailable';
export const FALLBACK_FOOTER =
  'When on, background jobs like Journal and the daily briefing use the other provider if theirs is signed out or out of quota. Their text, including your journal, goes to that provider and uses its subscription.';
export const READ_ONLY_DETAIL = 'Another device currently controls AI requests.';
export const STALE_PROVIDERS = 'Last reported by your computer. Reconnect to refresh.';

export function openSetupGuide() {
  void Linking.openURL(
    'https://github.com/opencore-x/lucidity/blob/main/apps/daemon/README.md'
  ).catch(() => Alert.alert('Couldn’t open the guide', 'Try again when your phone is online.'));
}

export function useComputerConnection() {
  const router = useRouter();
  const presence = useComputerStore((s) => s.presence);
  const status = useComputerStore((s) => s.status);
  const apiStatus = useApiNetworkStore((s) => s.status);
  const availability = useComputerAvailability();
  const configAvailability = useComputerAvailability('getConfig');
  const modelAvailability = useComputerAvailability('models');
  const config = useDaemonConfigStore((s) => s.config);
  const [checking, setChecking] = React.useState<ComputerProvider | null>(null);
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
  const connectionAttention = phoneOffline || (status === 'open' && !connected);

  const title = hasComputer ? machine : neverPaired ? 'Bring your AI along' : 'Your computer';
  const summary = neverPaired
    ? 'Add AI chat, coding, and access to your local workspaces. Tasks and projects work without a computer.'
    : connectionPending
      ? 'Checking your computer’s connection…'
      : availability.canSend
        ? 'Your computer is linked. Pick up a conversation whenever you’re ready.'
        : availability.state === 'offline'
          ? 'Open Lucidity on your computer to reconnect. Your conversations and drafts are saved.'
          : availability.detail;

  const close = React.useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/(dashboard)');
  }, [router]);
  const enterApp = () => {
    useNavPrefsStore.getState().completeOnboarding();
    router.replace('/(tabs)/(dashboard)');
  };
  const primary = neverPaired
    ? { label: 'Continue without a computer', onPress: enterApp }
    : null;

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

  const usedFor = config?.providerRoles ?? null;
  const switchedJobs = usedFor?.filter((role) => role.fallback).length ?? 0;
  const backgroundFallback = config?.backgroundFallback === true;
  const setBackgroundFallback = (enabled: boolean) =>
    useDaemonConfigStore.getState().setBackgroundFallback(enabled);

  const defaults = presence?.runtime?.defaults;
  const chatProvider = config?.chatProvider ?? defaults?.chat;
  const codeProvider = config?.codeProvider ?? defaults?.code;
  const providerRoles = (provider: ComputerProvider) => {
    const roles = [
      chatProvider === provider ? 'Chat' : null,
      codeProvider === provider ? 'Coding' : null,
    ].filter(Boolean);
    return roles.length ? `${roles.join(' & ')} default` : 'Available provider';
  };
  const unknownAllowance = Object.values(presence?.runtime?.providers ?? {}).some(
    (health) => health.auth === 'authenticated' && health.allowance === 'unknown'
  );
  const providersFooter = `Uses your provider subscriptions.${
    unknownAllowance ? ' Remaining usage limits aren’t reported here.' : ' Usage limits can change.'
  }`;

  const phoneStatus = phoneOnline
    ? 'Phone connected'
    : phoneOffline
      ? 'Check your connection'
      : 'Checking connection…';
  const accountServices =
    apiStatus === 'online' ? 'Connected' : apiStatus === 'offline' ? 'Unavailable' : 'Checking…';
  const aiConnection =
    status === 'open' ? 'Connected' : connectionPending ? 'Checking…' : 'Unavailable';
  const lastSeen = presence?.computer
    ? `${new Date(presence.computer.lastSeenAt).toLocaleString()}${!connected ? ' · saved status' : ''}`
    : null;

  return {
    router,
    presence,
    availability,
    configAvailability,
    modelAvailability,
    checking,
    retrying,
    hasComputer,
    neverPaired,
    connected,
    phoneOnline,
    phoneOffline,
    connectionLabel,
    connectionAttention,
    title,
    summary,
    primary,
    close,
    refreshProvider,
    retryConnection,
    providerRoles,
    providersFooter,
    usedFor,
    switchedJobs,
    backgroundFallback,
    setBackgroundFallback,
    phoneStatus,
    accountServices,
    aiConnection,
    lastSeen,
  };
}
