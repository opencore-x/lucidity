import * as React from 'react';
import { Host, List, Section, Text, Button, VStack } from '@expo/ui/swift-ui';
import { disabled, font, listStyle } from '@/lib/ui/modifiers';
import { useTaskTrash } from '@/hooks/useTaskTrash';
import { useColorScheme } from '@/hooks/useColorScheme';

export default function TaskTrashScreen() {
  const { query, restore, permanent, confirmPermanentDelete } = useTaskTrash();
  const { colorScheme } = useColorScheme();
  const rows = query.data?.pages.flatMap((page) => page.tasks) ?? [];
  return (
    <Host style={{ flex: 1 }} colorScheme={colorScheme}>
      <List modifiers={[listStyle('insetGrouped')]}>
        <Section footer={<Text>Tasks stay here for 30 days. Restoring keeps their comments, history and task number. Restore a parent before its subtasks.</Text>}>
          <Button label={query.isFetching ? 'Refreshing…' : 'Refresh'} onPress={() => void query.refetch()} modifiers={[disabled(query.isFetching)]} />
          {query.isPending ? <Text>{query.fetchStatus === 'paused' ? 'Connect to load Trash.' : 'Loading…'}</Text> : null}
          {query.isError ? <Text>Couldn’t load Trash. Tap Refresh to try again.</Text> : null}
          {restore.isError ? <Text>{restore.error.message}</Text> : null}
          {permanent.isError ? <Text>{permanent.error.message}</Text> : null}
          {query.isSuccess && !rows.length ? <Text>Trash is empty.</Text> : null}
        </Section>
        {rows.map((task) => (
          <Section key={task.id}>
            <VStack alignment="leading" spacing={6}>
              <Text>{task.title}</Text>
              <Text modifiers={[font({ size: 13 })]}>
                Deleted {new Date(task.deletedAt!).toLocaleDateString()}{task.taskNumber ? ` · #${task.taskNumber}` : ''}
              </Text>
              <Text modifiers={[font({ size: 13 })]}>Scheduled deletion: {new Date(new Date(task.deletedAt!).getTime() + 30 * 86400000).toLocaleString()}</Text>
            </VStack>
            <Button label={restore.isPending && restore.variables === task.id ? 'Restoring…' : 'Restore'}
              onPress={() => restore.mutate(task.id)} modifiers={[disabled(restore.isPending || permanent.isPending)]} />
            <Button label={permanent.isPending && permanent.variables?.id === task.id ? 'Deleting…' : 'Delete permanently'} role="destructive"
              onPress={() => confirmPermanentDelete(task)} modifiers={[disabled(restore.isPending || permanent.isPending)]} />
          </Section>
        ))}
        {query.hasNextPage ? <Button label="Load more" onPress={() => void query.fetchNextPage()} modifiers={[disabled(query.isFetching)]} /> : null}
      </List>
    </Host>
  );
}
