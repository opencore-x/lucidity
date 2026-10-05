import { Alert } from 'react-native';
import { taskSyncEnabled } from '@/lib/local-sync/task-config';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { projectsApi } from '@/api/projects';
import { cancelTaskFetches, invalidateTasks } from '@/hooks/taskCache';
import type { CreateProject, UpdateProject, Project } from '@lucidity/shared';

export function useProjects() {
  return useQuery({
    queryKey: ['projects'],
    queryFn: projectsApi.list,
  });
}

export function useProject(id: string) {
  return useQuery({
    queryKey: ['projects', id],
    queryFn: () => projectsApi.get(id),
    enabled: !!id,
  });
}

/**
 * The current user's effective access ('owner' | 'edit' | 'view') to a project,
 * read from whichever projects cache is already populated. Used by surfaces that
 * only have a projectId (e.g. the task sheet) to decide read-only gating without
 * an extra fetch. Inbox / no project → null (your own, always editable).
 */
export function useProjectAccess(projectId: string | null | undefined) {
  const { data: projects } = useProjects();
  if (!projectId) return null;
  return projects?.find((p) => p.id === projectId)?.userAccess ?? null;
}

function useRemoteCreateProject() {
  const queryClient = useQueryClient();

  return useMutation({
    networkMode: taskSyncEnabled ? 'always' : 'online',
    mutationFn: (data: CreateProject) => projectsApi.create(data),
    onMutate: async (newProject) => {
      // Cancel any outgoing refetches
      await queryClient.cancelQueries({ queryKey: ['projects'] });

      // Snapshot the previous value
      const previousProjects = queryClient.getQueryData<Project[]>(['projects']);

      // Create optimistic project
      const optimisticProject: Project = {
        id: `temp-${Date.now()}`,
        userId: 'temp-user',
        organizationId: newProject.organizationId ?? null,
        // Server-derived from the name; unknown until the row comes back.
        key: null,
        previousKeys: [],
        name: newProject.name,
        color: newProject.color ?? null,
        description: newProject.description ?? null,
        isArchived: newProject.isArchived ?? false,
        aiReviewDepth: newProject.aiReviewDepth ?? 'light',
        visibility: 'private',
        userAccess: 'owner',
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      // Optimistically update the cache
      queryClient.setQueryData<Project[]>(['projects'], (old) =>
        old ? [...old, optimisticProject] : [optimisticProject]
      );

      // Return context with the snapshot
      return { previousProjects };
    },
    onError: (_err, _newProject, context) => {
      // Rollback on error
      if (context?.previousProjects) {
        queryClient.setQueryData(['projects'], context.previousProjects);
      }
    },
    onSettled: () => {
      // Always refetch to ensure consistency
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });
}

export function useUpdateProject() {
  const queryClient = useQueryClient();

  return useMutation({
    networkMode: taskSyncEnabled ? 'always' : 'online',
    mutationFn: ({ id, data }: { id: string; data: UpdateProject }) =>
      projectsApi.update(id, data),
    onMutate: async ({ id, data }) => {
      if (taskSyncEnabled) return;
      await queryClient.cancelQueries({ queryKey: ['projects'] });
      const previousProjects = queryClient.getQueryData<Project[]>(['projects']);
      const previousProject = queryClient.getQueryData<Project>(['projects', id]);

      // Optimistically update the project in the list...
      queryClient.setQueryData<Project[]>(['projects'], (old) =>
        old?.map((project) =>
          project.id === id ? { ...project, ...data, updatedAt: new Date() } : project
        )
      );
      // ...and the individual query the detail screen reads, so e.g. a color change
      // reflects immediately instead of after a manual refresh / revisit.
      queryClient.setQueryData<Project>(['projects', id], (old) =>
        old ? { ...old, ...data, updatedAt: new Date() } : old
      );

      return { previousProjects, previousProject };
    },
    onError: (_err, { id }, context) => {
      if (taskSyncEnabled) Alert.alert('Couldn’t save project', 'Project settings need a connection. Please try again when connected.');
      if (context?.previousProjects) {
        queryClient.setQueryData(['projects'], context.previousProjects);
      }
      if (context?.previousProject) {
        queryClient.setQueryData(['projects', id], context.previousProject);
      }
    },
    onSettled: (_data, _err, { id }) => {
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      queryClient.invalidateQueries({ queryKey: ['projects', id] });
    },
  });
}

export function useDeleteProject() {
  const queryClient = useQueryClient();

  return useMutation({
    networkMode: taskSyncEnabled ? 'always' : 'online',
    mutationFn: (id: string) => projectsApi.delete(id),
    onMutate: async (id) => {
      if (taskSyncEnabled) return;
      await queryClient.cancelQueries({ queryKey: ['projects'] });
      await cancelTaskFetches(queryClient);

      const previousProjects = queryClient.getQueryData<Project[]>(['projects']);

      // Optimistically remove the project
      queryClient.setQueryData<Project[]>(['projects'], (old) =>
        old?.filter((project) => project.id !== id)
      );

      return { previousProjects };
    },
    onError: (_err, _id, context) => {
      if (taskSyncEnabled) Alert.alert('Couldn’t delete', 'Deleting this item needs a connection. Please try again when connected.');
      if (context?.previousProjects) {
        queryClient.setQueryData(['projects'], context.previousProjects);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      void invalidateTasks(queryClient);
    },
  });
}

function useLocalCreateProject() {
  return useMutation({ networkMode: 'always', retry: false, mutationFn: (data: CreateProject) => projectsApi.create(data) });
}
export const useCreateProject = taskSyncEnabled ? useLocalCreateProject : useRemoteCreateProject;
