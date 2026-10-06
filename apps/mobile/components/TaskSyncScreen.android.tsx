import * as React from 'react';
import {
  Host,
  LazyColumn,
  Column,
  Text,
  TextButton,
} from '@expo/ui/jetpack-compose';
import { fillMaxWidth, padding } from '@expo/ui/jetpack-compose/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { recoveryTitle, useTaskSyncReview } from '@/hooks/useTaskSyncReview';

export default function TaskSyncScreen() {
  const { sync, query, action, discard, retryConnection, label, help, needsSignIn, signInAgain } =
    useTaskSyncReview();
  const { colorScheme } = useColorScheme();
  return (
    <Host style={{ flex: 1 }} colorScheme={colorScheme}>
      <LazyColumn
        verticalArrangement={{ spacedBy: 20 }}
        modifiers={[fillMaxWidth(), padding(20, 20, 20, 20)]}
      >
        <Text style={{ fontSize: 20, fontWeight: 'bold' }}>{label}</Text>
        {help ? <Text>{help}</Text> : null}
        <Text>
          Tasks and edits are saved on this device. Keep Lucidity open when a
          connection returns to sync with your other devices.
        </Text>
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
          <TextButton
            enabled={!retryConnection.isPending}
            onClick={() => retryConnection.mutate()}
          >
            <Text>
              {retryConnection.isPending ? 'Connecting…' : 'Sync now'}
            </Text>
          </TextButton>
        ) : null}
        {needsSignIn ? <>
          <Text>Sign in again to resume sync. Your saved changes will stay on this device for this account.</Text>
          <TextButton enabled={!signInAgain.isPending} onClick={() => signInAgain.mutate()}><Text>Sign in again</Text></TextButton>
        </> : null}
        {signInAgain.isError ? <Text>{signInAgain.error.message}</Text> : null}
        {retryConnection.isError ? (
          <Text>{retryConnection.error.message}</Text>
        ) : null}
        <Text style={{ fontSize: 18, fontWeight: 'bold' }}>
          Changes needing attention
        </Text>
        <Text>
          A change can be rejected if access changed or its task was removed.
          Your saved copy stays here until you retry successfully or discard it.
        </Text>
        {query.isLoading ? <Text>Opening saved changes…</Text> : null}
        {query.isError ? (
          <TextButton onClick={() => void query.refetch()}>
            <Text>Try loading saved changes again</Text>
          </TextButton>
        ) : null}
        {query.isSuccess && !query.data.length ? (
          <Text>No changes need attention.</Text>
        ) : null}
        {action.isError ? <Text>{action.error.message}</Text> : null}
        {query.data?.map((record) => (
          <Column
            key={record.id}
            verticalArrangement={{ spacedBy: 6 }}
            modifiers={[fillMaxWidth()]}
          >
            <Text style={{ fontWeight: 'bold' }}>{recoveryTitle(record)}</Text>
            <Text>{record.reason}</Text>
            <Text style={{ fontSize: 13 }}>
              {record.createdAt.toLocaleString()}
            </Text>
            {record.retryOperationId ? (
              <Text>Retry saved. Waiting to sync.</Text>
            ) : (
              <TextButton
                enabled={!action.isPending}
                onClick={() => action.mutate({ kind: 'retry', record })}
              >
                <Text>Retry change</Text>
              </TextButton>
            )}
            <TextButton
              enabled={!action.isPending}
              onClick={() => action.mutate({ kind: 'copy', record })}
            >
              <Text>Copy to Inbox</Text>
            </TextButton>
            <TextButton
              enabled={!action.isPending}
              onClick={() => action.mutate({ kind: 'export', record })}
            >
              <Text>Export saved change</Text>
            </TextButton>
            <TextButton
              enabled={!action.isPending && !record.retryOperationId}
              onClick={() => discard(record)}
            >
              <Text>Discard saved change</Text>
            </TextButton>
          </Column>
        ))}
      </LazyColumn>
    </Host>
  );
}
