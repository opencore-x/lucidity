import * as React from 'react';
import { Host, LazyColumn, Column, Text, TextButton } from '@expo/ui/jetpack-compose';
import { fillMaxWidth, padding } from '@expo/ui/jetpack-compose/modifiers';
import { useTaskTrash } from '@/hooks/useTaskTrash';
import { useColorScheme } from '@/hooks/useColorScheme';

export default function TaskTrashScreen() {
  const { query, restore, permanent, confirmPermanentDelete } = useTaskTrash();
  const { colorScheme } = useColorScheme();
  const rows = query.data?.pages.flatMap((page) => page.tasks) ?? [];
  return (
    <Host style={{ flex: 1 }} colorScheme={colorScheme}>
      <LazyColumn verticalArrangement={{ spacedBy: 20 }} modifiers={[fillMaxWidth(), padding(20, 20, 20, 20)]}>
        <Text>Tasks stay here for 30 days. Restoring keeps their comments, history and task number. Restore a parent before its subtasks.</Text>
        <TextButton enabled={!query.isFetching} onClick={() => void query.refetch()}><Text>{query.isFetching ? 'Refreshing…' : 'Refresh'}</Text></TextButton>
        {query.isPending ? <Text>{query.fetchStatus === 'paused' ? 'Connect to load Trash.' : 'Loading…'}</Text> : null}
        {query.isError ? <Text>Couldn’t load Trash. Tap Refresh to try again.</Text> : null}
        {restore.isError ? <Text>{restore.error.message}</Text> : null}
        {permanent.isError ? <Text>{permanent.error.message}</Text> : null}
        {query.isSuccess && !rows.length ? <Text>Trash is empty.</Text> : null}
        {rows.map((task) => (
          <Column key={task.id} verticalArrangement={{ spacedBy: 6 }} modifiers={[fillMaxWidth()]}>
            <Text>{task.title}</Text>
            <Text style={{ fontSize: 13 }}>Deleted {new Date(task.deletedAt!).toLocaleDateString()}{task.taskNumber ? ` · #${task.taskNumber}` : ''}</Text>
            <Text style={{ fontSize: 13 }}>Scheduled deletion: {new Date(new Date(task.deletedAt!).getTime() + 30 * 86400000).toLocaleString()}</Text>
            <TextButton enabled={!restore.isPending && !permanent.isPending} onClick={() => restore.mutate(task.id)}>
              <Text>{restore.isPending && restore.variables === task.id ? 'Restoring…' : 'Restore'}</Text>
            </TextButton>
            <TextButton enabled={!restore.isPending && !permanent.isPending} onClick={() => confirmPermanentDelete(task)}>
              <Text>{permanent.isPending && permanent.variables?.id === task.id ? 'Deleting…' : 'Delete permanently'}</Text>
            </TextButton>
          </Column>
        ))}
        {query.hasNextPage ? <TextButton enabled={!query.isFetching} onClick={() => void query.fetchNextPage()}><Text>Load more</Text></TextButton> : null}
      </LazyColumn>
    </Host>
  );
}
