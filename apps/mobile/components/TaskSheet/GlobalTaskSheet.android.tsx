import * as React from 'react';
import { Alert, Text, View } from 'react-native';
import { TASK_STATUS_VALUES, type Task } from '@lucidity/shared';
import { useSheetStore } from '@/stores/sheetStore';
import { useProject } from '@/hooks/useProjects';
import { useTasks, useUpdateTask, useDeleteTask } from '@/hooks/useTasks';
import { EntityEditor, EditorAction, EditorField } from '@/components/native/EntityEditor.android';

const STATUS_LABELS: Record<Task['status'], string> = {
  pending: 'Pending',
  in_progress: 'In progress',
  completed: 'Completed',
  blocked: 'Blocked',
  deferred: 'Deferred',
};

export function GlobalTaskSheet() {
  const presented = useSheetStore((s) => s.isPresented);
  const task = useSheetStore((s) => s.taskStack.at(-1));
  const close = useSheetStore((s) => s.resetState);
  return presented && task ? (
    <EntityEditor title="Task" onClose={close}>
      <TaskEditor key={task.id} task={task} />
    </EntityEditor>
  ) : null;
}

function TaskEditor({ task }: { task: Task }) {
  const [title, setTitle] = React.useState(task.title);
  const [description, setDescription] = React.useState(task.description ?? '');
  const [status, setStatus] = React.useState(task.status);
  const project = useProject(task.projectId ?? '');
  // Unknown access stays read-only until the API resolves it. Inbox tasks are personal.
  const canEdit =
    !task.projectId || project.data?.userAccess === 'owner' || project.data?.userAccess === 'edit';
  const update = useUpdateTask();
  const remove = useDeleteTask();
  const children = useTasks({ projectId: task.projectId });
  const close = useSheetStore((s) => s.resetState);
  const drillDown = useSheetStore((s) => s.drillDown);
  const goBack = useSheetStore((s) => s.goBack);
  const depth = useSheetStore((s) => s.taskStack.length);
  const pending = update.isPending || remove.isPending;
  const failure = (error: Error) => Alert.alert('Could not save task', error.message);
  const save = () => {
    if (!canEdit || !title.trim() || pending) return;
    update.mutate(
      {
        id: task.id,
        data: { title: title.trim(), description: description.trim() || null, status },
      },
      { onSuccess: close, onError: failure }
    );
  };
  const deleteTask = () =>
    Alert.alert('Delete task', `Delete “${task.title}” and its subtasks?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          if (canEdit && !pending) remove.mutate(task.id, { onSuccess: close, onError: failure });
        },
      },
    ]);
  return (
    <>
      {depth > 1 ? <EditorAction label="Back to parent task" onPress={goBack} /> : null}
      <EditorField
        label="Title"
        value={title}
        onChangeText={setTitle}
        editable={canEdit && !pending}
        maxLength={500}
      />
      <EditorField
        label="Description"
        value={description}
        onChangeText={setDescription}
        editable={canEdit && !pending}
        multiline
      />
      {!canEdit ? (
        <Text style={{ color: '#8E8E93' }}>
          {project.isPending ? 'Checking access…' : 'Read-only task'}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
        {TASK_STATUS_VALUES.map((value) => (
          <EditorAction
            key={value}
            label={`${status === value ? '✓ ' : ''}${STATUS_LABELS[value]}`}
            onPress={() => setStatus(value)}
            disabled={!canEdit || pending}
          />
        ))}
      </View>
      {canEdit ? (
        <EditorAction
          label={pending ? 'Saving…' : 'Save task'}
          onPress={save}
          disabled={pending || !title.trim()}
        />
      ) : null}
      {children.data
        ?.filter((child) => child.parentTaskId === task.id)
        .map((child) => (
          <EditorAction key={child.id} label={child.title} onPress={() => drillDown(child)} />
        ))}
      {canEdit ? (
        <EditorAction label="Delete task" onPress={deleteTask} disabled={pending} destructive />
      ) : null}
    </>
  );
}
