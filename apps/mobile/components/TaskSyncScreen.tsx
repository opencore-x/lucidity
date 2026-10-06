import * as React from 'react';
import { Host, List, Section, Text, Button, VStack } from '@expo/ui/swift-ui';
import { disabled, font, listStyle, foregroundStyle } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { recoveryTitle, useTaskSyncReview } from '@/hooks/useTaskSyncReview';

export default function TaskSyncScreen() {
  const { sync, query, action, discard, retryConnection, label, help, needsSignIn, signInAgain } =
    useTaskSyncReview();
  const { colorScheme } = useColorScheme();
  return (
    <Host style={{ flex: 1 }} colorScheme={colorScheme}>
      <List modifiers={[listStyle('insetGrouped')]}>
        <Section
          title="Saved tasks"
          footer={
            <Text>
              Tasks and edits are saved on this device. Keep Lucidity open when
              a connection returns to sync with your other devices.
            </Text>
          }
        >
          <Text>{label}</Text>
          {help ? <Text>{help}</Text> : null}
          {sync && !sync.status.hasSynced ? (
            <Text>
              The first download has not finished. Previously saved tasks will
              appear when it completes. You can still add tasks now.
            </Text>
          ) : null}
          {sync?.pending ? (
            <Text>{sync.pending} changes waiting to sync</Text>
          ) : null}
          {sync?.status.lastSyncedAt ? (
            <Text>Last synced {sync.status.lastSyncedAt.toLocaleString()}</Text>
          ) : null}
          {sync ? (
            <Button
              label={retryConnection.isPending ? 'Connecting…' : 'Sync now'}
              onPress={() => retryConnection.mutate()}
              modifiers={[disabled(retryConnection.isPending)]}
            />
          ) : null}
        {needsSignIn ? <>
          <Text>Sign in again to resume sync. Your saved changes will stay on this device for this account.</Text>
          <Button label="Sign in again" onPress={() => signInAgain.mutate()} modifiers={[disabled(signInAgain.isPending)]} />
        </> : null}
        {signInAgain.isError ? <Text>{signInAgain.error.message}</Text> : null}
          {retryConnection.isError ? (
            <Text>{retryConnection.error.message}</Text>
          ) : null}
        </Section>
        <Section
          title="Changes needing attention"
          footer={
            <Text>
              A change can be rejected if access changed or its task was
              removed. Your saved copy stays here until you retry successfully
              or discard it.
            </Text>
          }
        >
          {query.isLoading ? <Text>Opening saved changes…</Text> : null}
          {query.isError ? (
            <Button
              label="Try loading saved changes again"
              onPress={() => void query.refetch()}
            />
          ) : null}
          {query.isSuccess && !query.data.length ? (
            <Text>No changes need attention.</Text>
          ) : null}
          {action.isError ? <Text>{action.error.message}</Text> : null}
        </Section>
        {query.data?.map((record) => (
          <Section key={record.id}>
            <VStack alignment="leading" spacing={6}>
              <Text modifiers={[font({ weight: 'semibold' })]}>
                {recoveryTitle(record)}
              </Text>
              <Text>{record.reason}</Text>
              <Text
                modifiers={[font({ size: 13 }), foregroundStyle('secondary')]}
              >
                {record.createdAt.toLocaleString()}
              </Text>
            </VStack>
            {record.retryOperationId ? (
              <Text>Retry saved. Waiting to sync.</Text>
            ) : (
              <Button
                label="Retry change"
                onPress={() => action.mutate({ kind: 'retry', record })}
                modifiers={[disabled(action.isPending)]}
              />
            )}
            <Button
              label="Copy to Inbox"
              onPress={() => action.mutate({ kind: 'copy', record })}
              modifiers={[disabled(action.isPending)]}
            />
            <Button
              label="Export saved change"
              onPress={() => action.mutate({ kind: 'export', record })}
              modifiers={[disabled(action.isPending)]}
            />
            <Button
              label="Discard saved change"
              role="destructive"
              onPress={() => discard(record)}
              modifiers={[
                disabled(action.isPending || !!record.retryOperationId),
              ]}
            />
          </Section>
        ))}
      </List>
    </Host>
  );
}
