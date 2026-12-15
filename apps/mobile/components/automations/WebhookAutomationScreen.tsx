import * as React from 'react';
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { useQueryClient } from '@tanstack/react-query';
import {
  Check,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  Clock3,
  Copy as CopyIcon,
  KeyRound,
  type LucideIcon,
} from 'lucide-react-native';
import type { WebhookAutomation } from '@lucidity/shared';
import { getApiUrl } from '@/api/client';
import { useColorScheme } from '@/hooks/useColorScheme';
import { ensureReminderDelivery } from '@/lib/notifications';
import {
  useWebhookAutomations,
  webhookAutomationsApi,
  webhookAutomationsKey,
} from '@/api/webhookAutomations';
import { Action, AutomationPage, Copy, Field, Panel, useAutomationColors } from './controls';

type Refresh = ReturnType<typeof useWebhookAutomations>['refetch'];
type SaveTarget = 'secret' | 'alerts' | 'push';
type CheckResult = 'checking' | 'waiting' | 'failed';

export default function WebhookAutomationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useWebhookAutomations();
  const [pulling, setPulling] = React.useState(false);
  const rule = query.data?.find((item) => item.id === id);
  const pullToRefresh = async () => {
    setPulling(true);
    try {
      await query.refetch({ cancelRefetch: false });
    } finally {
      setPulling(false);
    }
  };
  return (
    <AutomationPage
      title={rule?.name ?? 'Webhook automation'}
      refreshing={pulling}
      onRefresh={() => void pullToRefresh()}>
      {rule ? (
        <WebhookSettings
          key={rule.id}
          rule={rule}
          refresh={query.refetch}
          refreshFailed={query.isRefetchError}
        />
      ) : (
        <Panel>
          <Copy>
            {query.isPending
              ? 'Loading automation…'
              : query.isError
                ? 'Could not load automation.'
                : 'This automation is unavailable.'}
          </Copy>
          {!query.isPending && <Action label="Refresh" onPress={() => void query.refetch()} />}
        </Panel>
      )}
    </AutomationPage>
  );
}

function WebhookSettings({
  rule,
  refresh,
  refreshFailed,
}: {
  rule: WebhookAutomation;
  refresh: Refresh;
  refreshFailed: boolean;
}) {
  const colors = useAutomationColors();
  const cache = useQueryClient();
  const [secret, setSecret] = React.useState('');
  const [replacing, setReplacing] = React.useState(false);
  const [saving, setSaving] = React.useState<SaveTarget | null>(null);
  const [saveError, setSaveError] = React.useState<{ target: SaveTarget; message: string } | null>(
    null
  );
  const [copyResult, setCopyResult] = React.useState<'copied' | 'failed' | null>(null);
  const [checkResult, setCheckResult] = React.useState<CheckResult | null>(null);
  const [pushNote, setPushNote] = React.useState<string | null>(null);
  const blocked = saving !== null || checkResult === 'checking';
  const verified = Boolean(rule.verifiedAt);

  const save = async (
    target: SaveTarget,
    operation: () => Promise<WebhookAutomation>,
    done?: () => void | Promise<void>
  ) => {
    setSaving(target);
    setSaveError(null);
    try {
      const saved = await operation();
      await cache.cancelQueries({ queryKey: webhookAutomationsKey });
      cache.setQueryData<WebhookAutomation[]>(webhookAutomationsKey, (previous) =>
        previous?.map((item) => (item.id === saved.id ? saved : item))
      );
      await done?.();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not save changes.';
      setSaveError({ target, message });
      AccessibilityInfo.announceForAccessibility(message);
    } finally {
      setSaving(null);
    }
  };

  const checkForTest = async () => {
    setCheckResult('checking');
    try {
      const { data } = await refresh({ cancelRefetch: false, throwOnError: true });
      const next = data?.find((item) => item.id === rule.id);
      if (!next) {
        setCheckResult(null);
      } else if (next.verifiedAt) {
        setCheckResult(null);
        AccessibilityInfo.announceForAccessibility(
          next.enabled
            ? 'Webhook verified. Alerts are on.'
            : 'Webhook verified. You can now enable alerts.'
        );
      } else {
        setCheckResult('waiting');
        AccessibilityInfo.announceForAccessibility('Still waiting for a matching signed test.');
      }
    } catch {
      setCheckResult('failed');
      AccessibilityInfo.announceForAccessibility('Could not check for the test. Try again.');
    }
  };

  const copyCallback = async () => {
    let copied = false;
    try {
      const endpoint = new URL(rule.endpointPath, getApiUrl()).href;
      copied = await Clipboard.setStringAsync(endpoint);
    } catch {
      // Treat clipboard errors the same as the clipboard declining the write.
    }
    setCopyResult(copied ? 'copied' : 'failed');
    AccessibilityInfo.announceForAccessibility(
      copied ? 'Callback URL copied.' : 'Could not copy callback URL.'
    );
  };

  const setAlerts = (enabled: boolean) =>
    void save('alerts', () => webhookAutomationsApi.update(rule.id, { enabled }));

  const SecretStatusIcon = verified ? CircleCheck : rule.hasSecret ? Clock3 : KeyRound;
  const callbackRow = (
    <>
      <SettingsAction
        label={copyResult === 'copied' ? 'Callback URL copied' : 'Copy callback URL'}
        icon={copyResult === 'copied' ? Check : CopyIcon}
        onPress={() => void copyCallback()}
      />
      {copyResult === 'failed' && (
        <Feedback error>Could not copy callback URL. Try again.</Feedback>
      )}
    </>
  );
  const secretForm = (
    <>
      {replacing && (
        <Copy muted>Saving a new secret pauses alerts and requires a fresh signed test.</Copy>
      )}
      <Field
        label={replacing ? 'New signing secret' : 'Signing secret'}
        placeholder="Paste signing secret"
        value={secret}
        onChangeText={setSecret}
        editable={!blocked}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        importantForAutofill="no"
      />
      {saveError?.target === 'secret' && <Feedback error>{saveError.message}</Feedback>}
      <Action
        label={saving === 'secret' ? 'Saving…' : 'Save signing secret'}
        disabled={blocked || !secret.trim()}
        onPress={() =>
          void save(
            'secret',
            () => webhookAutomationsApi.setSecret(rule.id, secret),
            () => {
              setSecret('');
              setReplacing(false);
              setCheckResult(null);
              AccessibilityInfo.announceForAccessibility(
                'Signing secret saved. Send a signed test.'
              );
            }
          )
        }
      />
    </>
  );

  return (
    <>
      {refreshFailed && (verified || !rule.hasSecret || checkResult !== 'failed') && (
        <Feedback error>Could not refresh the saved automation. Pull down to retry.</Feedback>
      )}
      <SettingsGroup>
        <View style={styles.status}>
          <SecretStatusIcon color={colors.accent} size={20} accessible={false} />
          <View style={styles.flex}>
            <Text accessibilityRole="header" style={[styles.statusTitle, { color: colors.text }]}>
              {verified
                ? 'Webhook verified'
                : rule.hasSecret
                  ? 'Awaiting signed test'
                  : 'Connect your webhook'}
            </Text>
            <Text style={[styles.detail, { color: colors.muted }]}>
              {rule.enabled ? 'Alerts on' : 'Alerts paused'}
              {rule.hasSecret && !verified ? ' · Signing secret saved' : ''}
            </Text>
          </View>
        </View>
        {!rule.hasSecret ? (
          <>
            <Copy muted>
              Add the callback URL at your provider, subscribe to {rule.eventType}, then paste the
              endpoint’s signing secret here.
            </Copy>
            {callbackRow}
            {secretForm}
          </>
        ) : verified ? (
          <>
            <Copy muted>
              {rule.enabled
                ? `Matching ${rule.eventType} events appear in Activity.`
                : 'Enable alerts to start receiving new matching events in Activity.'}
            </Copy>
            {rule.lastDeliveryAt && (
              <Text style={[styles.detail, { color: colors.muted }]}>
                Last Activity alert · {new Date(rule.lastDeliveryAt).toLocaleString()}
              </Text>
            )}
            {saveError?.target === 'alerts' && <Feedback error>{saveError.message}</Feedback>}
            {rule.enabled ? (
              <SettingsAction
                label={saving === 'alerts' ? 'Pausing…' : 'Pause alerts'}
                disabled={blocked || replacing}
                onPress={() => setAlerts(false)}
              />
            ) : (
              <Action
                label={saving === 'alerts' ? 'Enabling…' : 'Enable alerts'}
                disabled={blocked || replacing}
                onPress={() => setAlerts(true)}
              />
            )}
          </>
        ) : (
          <>
            {rule.eventType === 'user.created' ? (
              <Text style={[styles.detail, { color: colors.text }]}>
                Send a signed sample from your provider. In Clerk, open the endpoint’s{' '}
                <Text style={styles.emphasis}>Testing</Text> tab, choose{' '}
                <Text style={styles.emphasis}>user.created</Text>, then tap{' '}
                <Text style={styles.emphasis}>Send Example</Text>.
              </Text>
            ) : (
              <Copy>
                Send a signed {rule.eventType} sample from your provider’s webhook endpoint.
              </Copy>
            )}
            <Copy muted>
              The sample only verifies the webhook. Check for it here, then enable alerts.
            </Copy>
            {checkResult === 'waiting' && (
              <Feedback>
                Still waiting for a matching signed test. Check the delivery in your provider, then
                try again.
              </Feedback>
            )}
            {checkResult === 'failed' && (
              <Feedback error>Could not check for the test. Try again.</Feedback>
            )}
            <Action
              label={checkResult === 'checking' ? 'Checking…' : 'Check for test'}
              disabled={blocked || replacing}
              onPress={() => void checkForTest()}
            />
          </>
        )}
      </SettingsGroup>

      <SettingsGroup title="Alert preview">
        <Copy>{rule.message}</Copy>
        <View style={[styles.switchRow, { borderTopColor: colors.border }]}>
          <View style={styles.flex}>
            <Copy>Push alerts</Copy>
            <Text style={[styles.detail, { color: colors.muted }]}>
              Also notify registered devices
            </Text>
          </View>
          <Switch
            accessibilityLabel="Push alerts"
            accessibilityHint="Also notify registered devices when alerts are on"
            value={rule.push}
            disabled={blocked}
            hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
            onValueChange={(push) =>
              void save(
                'push',
                () => webhookAutomationsApi.update(rule.id, { push }),
                async () => {
                  setPushNote(null);
                  if (
                    push &&
                    (await ensureReminderDelivery(true).catch(() => 'unavailable')) !== 'server'
                  ) {
                    const message =
                      'This device isn’t registered for push. When alerts are on, they still appear in Activity.';
                    setPushNote(message);
                    AccessibilityInfo.announceForAccessibility(message);
                  }
                }
              )
            }
          />
        </View>
        {saveError?.target === 'push' && <Feedback error>{saveError.message}</Feedback>}
        {pushNote && <Feedback>{pushNote}</Feedback>}
      </SettingsGroup>

      {rule.hasSecret && (
        <SettingsGroup title="Webhook setup" rows>
          {callbackRow}
          <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }}>
            <SettingsAction
              label={replacing ? 'Cancel secret replacement' : 'Replace signing secret'}
              icon={replacing ? ChevronUp : ChevronDown}
              expanded={replacing}
              disabled={blocked}
              onPress={() => {
                setSecret('');
                if (saveError?.target === 'secret') setSaveError(null);
                setReplacing(!replacing);
              }}
            />
          </View>
          {replacing && <View style={styles.replacementForm}>{secretForm}</View>}
        </SettingsGroup>
      )}
    </>
  );
}

function SettingsGroup({
  title,
  rows,
  children,
}: {
  title?: string;
  rows?: boolean;
  children: React.ReactNode;
}) {
  const colors = useAutomationColors();
  const { colorScheme } = useColorScheme();
  const surface =
    Platform.OS === 'ios' ? (colorScheme === 'dark' ? '#1C1C1E' : '#F5F5F7') : colors.surface;
  return (
    <View style={styles.group}>
      {title && (
        <Text accessibilityRole="header" style={[styles.groupTitle, { color: colors.muted }]}>
          {title}
        </Text>
      )}
      <View style={[styles.groupSurface, rows && styles.groupRows, { backgroundColor: surface }]}>
        {children}
      </View>
    </View>
  );
}

function SettingsAction({
  label,
  onPress,
  disabled,
  icon: Icon,
  expanded,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  icon?: LucideIcon;
  expanded?: boolean;
}) {
  const colors = useAutomationColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, expanded }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.actionRow, { opacity: disabled || pressed ? 0.55 : 1 }]}>
      <Text style={[styles.flex, styles.actionLabel, { color: colors.accent }]}>{label}</Text>
      {Icon && <Icon size={17} color={colors.muted} accessible={false} />}
    </Pressable>
  );
}

function Feedback({ children, error }: { children: string; error?: boolean }) {
  const colors = useAutomationColors();
  return (
    <Text
      accessibilityRole={error ? 'alert' : undefined}
      style={[styles.detail, { color: error ? colors.error : colors.text }]}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  group: { gap: 7 },
  groupTitle: { fontSize: 13, fontWeight: '600', paddingHorizontal: 14 },
  groupSurface: { borderRadius: 16, borderCurve: 'continuous', padding: 14, gap: 10 },
  groupRows: { paddingVertical: 2, gap: 0 },
  replacementForm: { gap: 10, paddingVertical: 10 },
  status: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  flex: { flex: 1 },
  statusTitle: { fontSize: 17, fontWeight: '700' },
  detail: { fontSize: 14, lineHeight: 19 },
  emphasis: { fontWeight: '600' },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingVertical: 8,
    gap: 10,
  },
  actionLabel: { fontSize: 15, fontWeight: '600' },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
