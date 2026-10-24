import * as React from 'react';
import { Alert, Text } from 'react-native';
import { useRouter } from 'expo-router';
import type { Project } from '@lucidity/shared';
import { useProjectSheetStore } from '@/stores/projectSheetStore';
import { useProject, useUpdateProject, useDeleteProject } from '@/hooks/useProjects';
import { EntityEditor, EditorAction, EditorField } from '@/components/native/EntityEditor.android';

export function GlobalProjectSheet() {
  const presented = useProjectSheetStore((s) => s.isPresented);
  const project = useProjectSheetStore((s) => s.project);
  return presented && project ? <ProjectEditor key={project.id} project={project} /> : null;
}

function ProjectEditor({ project }: { project: Project }) {
  const [name, setName] = React.useState(project.name);
  const [description, setDescription] = React.useState(project.description ?? '');
  const current = useProject(project.id);
  const canEdit = current.data?.userAccess === 'owner' || current.data?.userAccess === 'edit';
  const canDelete = current.data?.userAccess === 'owner';
  const update = useUpdateProject();
  const remove = useDeleteProject();
  const router = useRouter();
  const close = () => {
    useProjectSheetStore.getState().closeSheet();
    useProjectSheetStore.getState().onDismissed();
  };
  const pending = update.isPending || remove.isPending;
  const failure = (error: Error) => Alert.alert('Could not save project', error.message);
  const save = () => {
    if (!canEdit || !name.trim() || pending) return;
    update.mutate(
      { id: project.id, data: { name: name.trim(), description: description.trim() } },
      { onSuccess: close, onError: failure }
    );
  };
  const deleteProject = () =>
    Alert.alert('Delete project', `Delete “${project.name}” and all its tasks?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          if (canDelete && !pending)
            remove.mutate(project.id, {
              onSuccess: () => {
                close();
                router.dismissTo('/(tabs)/(projects)/projects');
              },
              onError: failure,
            });
        },
      },
    ]);
  return (
    <EntityEditor title="Project" onClose={close}>
      <EditorField
        label="Name"
        value={name}
        onChangeText={setName}
        editable={canEdit && !pending}
        maxLength={255}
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
          {current.isPending ? 'Checking access…' : 'Read-only project'}
        </Text>
      ) : null}
      {canEdit ? (
        <EditorAction
          label={pending ? 'Saving…' : 'Save project'}
          onPress={save}
          disabled={pending || !name.trim()}
        />
      ) : null}
      {canDelete ? (
        <EditorAction
          label="Delete project"
          onPress={deleteProject}
          disabled={pending}
          destructive
        />
      ) : null}
    </EntityEditor>
  );
}
