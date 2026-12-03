import * as React from 'react';
import { useLocalSearchParams } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { useQueryClient } from '@tanstack/react-query';
import type { WebhookAutomation } from '@lucidity/shared';
import { getApiUrl } from '@/api/client';
import { ensureReminderDelivery } from '@/lib/notifications';
import {
  useWebhookAutomations,
  webhookAutomationsApi,
  webhookAutomationsKey,
  webhookStatus,
} from '@/api/webhookAutomations';
import { Action, AutomationPage, Copy, Field, Panel } from './controls';

export default function WebhookAutomationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useWebhookAutomations();
  const rule = query.data?.find((item) => item.id === id);
  return (
    <AutomationPage
      title={rule?.name ?? 'Webhook automation'}
      refreshing={query.isFetching}
      onRefresh={() => void query.refetch()}
    >
      {rule && query.isError && (
        <Copy>Could not refresh the saved automation.</Copy>
      )}
      {rule ? (
        <WebhookSettings
          key={rule.id}
          rule={rule}
          refresh={query.refetch}
          checking={query.isFetching}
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
          {!query.isPending && (
            <Action
              label="Refresh"
              secondary
              onPress={() => void query.refetch()}
            />
          )}
        </Panel>
      )}
    </AutomationPage>
  );
}

function WebhookSettings({
  rule,
  refresh,
  checking,
}: {
  rule: WebhookAutomation;
  refresh: () => Promise<unknown>;
  checking: boolean;
}) {
  const cache = useQueryClient();
  const [secret, setSecret] = React.useState('');
  const [editingSecret, setEditingSecret] = React.useState(!rule.hasSecret);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [pushNote, setPushNote] = React.useState<string | null>(null);
  const save = async (
    operation: () => Promise<WebhookAutomation>,
    done?: () => void | Promise<void>,
  ) => {
    setBusy(true);
    setError(null);
    try {
      const saved = await operation();
      await cache.cancelQueries({ queryKey: webhookAutomationsKey });
      cache.setQueryData<WebhookAutomation[]>(
        webhookAutomationsKey,
        (previous) =>
          previous?.map((item) => (item.id === saved.id ? saved : item)),
      );
      await done?.();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not save changes.',
      );
    } finally {
      setBusy(false);
    }
  };
  const endpoint = new URL(rule.endpointPath, getApiUrl()).href;
  return (
    <>
      <Panel>
        <Copy title>{webhookStatus(rule)}</Copy>
        <Copy>{rule.message}</Copy>
        <Copy muted>Event · {rule.eventType}</Copy>
        {rule.lastDeliveryAt && (
          <Copy muted>
            Last Activity alert ·{' '}
            {new Date(rule.lastDeliveryAt).toLocaleString()}
          </Copy>
        )}
        {rule.verifiedAt && (
          <Action
            label={rule.enabled ? 'Pause' : 'Enable'}
            secondary
            disabled={busy}
            onPress={() =>
              void save(() =>
                webhookAutomationsApi.update(rule.id, {
                  enabled: !rule.enabled,
                }),
              )
            }
          />
        )}
        <Action
          label={rule.push ? 'Turn off push alerts' : 'Turn on push alerts'}
          secondary
          disabled={busy}
          onPress={() =>
            void save(
              () => webhookAutomationsApi.update(rule.id, { push: !rule.push }),
              async () => {
                setPushNote(null);
                if (
                  !rule.push &&
                  (await ensureReminderDelivery(true).catch(
                    () => 'unavailable',
                  )) !== 'server'
                ) {
                  setPushNote(
                    'This device isn’t registered for push. New alerts will still appear in Activity.',
                  );
                }
              },
            )
          }
        />
        {pushNote && <Copy muted>{pushNote}</Copy>}
      </Panel>
      <Panel>
        <Copy title>Webhook setup</Copy>
        <Action
          label={copied ? 'Callback URL copied' : 'Copy callback URL'}
          secondary
          onPress={() => {
            void Clipboard.setStringAsync(endpoint)
              .then(setCopied)
              .catch(() => setError('Could not copy callback URL.'));
          }}
        />
        {editingSecret ? (
          <>
            {rule.hasSecret && (
              <Copy muted>
                Replacing the secret pauses the rule until a new test arrives.
              </Copy>
            )}
            <Field
              label="Signing secret"
              value={secret}
              onChangeText={setSecret}
              editable={!busy}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              importantForAutofill="no"
            />
            <Action
              label="Save secret"
              disabled={busy || !secret.trim()}
              onPress={() =>
                void save(
                  () => webhookAutomationsApi.setSecret(rule.id, secret),
                  () => {
                    setSecret('');
                    setEditingSecret(false);
                  },
                )
              }
            />
            {rule.hasSecret && (
              <Action
                label="Cancel"
                secondary
                disabled={busy}
                onPress={() => {
                  setSecret('');
                  setEditingSecret(false);
                }}
              />
            )}
          </>
        ) : (
          <Action
            label="Replace signing secret"
            secondary
            disabled={busy}
            onPress={() => setEditingSecret(true)}
          />
        )}
        {rule.hasSecret && !rule.verifiedAt && (
          <>
            <Copy muted>
              Send a signed {rule.eventType} test from the provider.
            </Copy>
            <Action
              label={checking ? 'Checking…' : 'Check for test'}
              secondary
              disabled={checking || busy}
              onPress={() => {
                setError(null);
                void refresh();
              }}
            />
          </>
        )}
        {error && <Copy>{error}</Copy>}
      </Panel>
    </>
  );
}
