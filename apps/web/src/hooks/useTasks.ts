import { createCaptureContext } from '@lucidity/shared';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiClient } from '~/api/client'
import { useAuthReady } from '~/providers/ApiProvider'
import type { CreateTask, UpdateTask, Task } from '@lucidity/shared'

export function useTasks() {
  const authReady = useAuthReady()
  return useQuery({
    queryKey: ['tasks'],
    queryFn: async () => {
      const res = await apiClient<{ tasks: Task[]; total: number; hasMore: boolean }>('/api/tasks?limit=200')
      return res.tasks
    },
    enabled: authReady,
  })
}

export function useTask(id: string) {
  const authReady = useAuthReady()
  return useQuery({
    queryKey: ['tasks', id],
    queryFn: () => apiClient<Task>(`/api/tasks/${id}`),
    enabled: authReady && !!id,
  })
}

export function useCreateTask() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (data: CreateTask) =>
      apiClient<Task>('/api/tasks', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    onMutate: async (newTask) => {
      newTask.captureContext = createCaptureContext('web', newTask);
      await queryClient.cancelQueries({ queryKey: ['tasks'] })
      const previousTasks = queryClient.getQueryData<Task[]>(['tasks'])

      const optimisticTask: Task = {
        id: `temp-${Date.now()}`,
        userId: 'temp-user',
        title: newTask.title,
        projectId: newTask.projectId ?? null,
        milestoneId: newTask.milestoneId ?? null,
        parentTaskId: newTask.parentTaskId ?? null,
        assigneeId: newTask.assigneeId ?? null,
        // Only a move creates these, so a brand new task has none.
        previousIdentifiers: [],
        description: newTask.description ?? null,
        status: newTask.status ?? 'pending',
        priority: newTask.priority ?? 500,
        position: null,
        taskNumber: null,
        completedAt: null,
        dueDate: newTask.dueDate
          ? new Date(newTask.dueDate as string | number | Date)
          : null,
        reminderAt: newTask.reminderAt
          ? new Date(newTask.reminderAt as string | number | Date)
          : null,
        recurringFrequency: newTask.recurringFrequency ?? null,
        reviewedAt: null,
        activeTimerStartedAt: null,
        totalElapsedSeconds: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      }

      queryClient.setQueryData<Task[]>(['tasks'], (old) =>
        old ? [...old, optimisticTask] : [optimisticTask],
      )

      return { previousTasks }
    },
    onError: (_err, _newTask, context) => {
      if (context?.previousTasks) {
        queryClient.setQueryData(['tasks'], context.previousTasks)
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] })
      queryClient.invalidateQueries({ queryKey: ['milestoneProgress'] })
    },
  })
}

export function useUpdateTask() {
  const queryClient = useQueryClient()
  type Variables = { id: string; data: UpdateTask; occurrenceId?: string }

  return useMutation({
    mutationFn: ({ id, data, occurrenceId }: Variables) =>
      apiClient<Task>(`/api/tasks/${id}${occurrenceId ? '/complete' : ''}`, {
        method: 'PATCH',
        body: JSON.stringify(occurrenceId ? { occurrenceId, state: 'completed' } : data),
      }),
    onMutate: async (variables) => {
      const { id, data } = variables
      const task = queryClient.getQueryData<Task[]>(['tasks'])?.find((row) => row.id === id)
        ?? queryClient.getQueryData<Task>(['tasks', id])
      if (task?.recurringFrequency && data.status === 'completed' && data.recurringFrequency !== null) {
        if (!task.currentOccurrenceId) throw new Error('Refresh this task before completing it.')
        if (Object.entries(data).some(([key, value]) => key !== 'status' && value !== undefined)) {
          throw new Error('Save other changes before completing this occurrence.')
        }
        variables.occurrenceId = task.currentOccurrenceId
      }
      await queryClient.cancelQueries({ queryKey: ['tasks'] })
      const previousTasks = queryClient.getQueryData<Task[]>(['tasks'])

      queryClient.setQueryData<Task[]>(['tasks'], (old) =>
        old?.map((task) =>
          task.id === id ? { ...task, ...data, updatedAt: new Date() } : task,
        ),
      )

      return { previousTasks }
    },
    onSuccess: (task) => {
      queryClient.setQueryData<Task[]>(['tasks'], (old) => old?.map((row) => row.id === task.id ? task : row))
      queryClient.setQueryData(['tasks', task.id], task)
    },
    onError: (_err, _vars, context) => {
      if (context?.previousTasks) {
        queryClient.setQueryData(['tasks'], context.previousTasks)
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] })
      queryClient.invalidateQueries({ queryKey: ['milestoneProgress'] })
    },
  })
}

export function useToggleTask() {
  const queryClient = useQueryClient()
  type Completion = { id: string; state: 'completed' | 'pending'; occurrenceId?: string; needsRefresh: boolean }
  const mutation = useMutation({
    mutationFn: (input: Completion) => {
      if (input.needsRefresh) return Promise.reject(new Error('Refresh this task before completing it.'))
      return apiClient<Task>(`/api/tasks/${input.id}/complete`, { method: 'PATCH', body: JSON.stringify(input) })
    },
    onMutate: async ({ id, state }) => {
      await queryClient.cancelQueries({ queryKey: ['tasks'] })
      const previousTasks = queryClient.getQueryData<Task[]>(['tasks'])
      queryClient.setQueryData<Task[]>(['tasks'], (old) => old?.map((task) => task.id === id
        ? { ...task, status: state, completedAt: state === 'completed' ? new Date() : null } : task))
      return { previousTasks }
    },
    onSuccess: (task) => {
      queryClient.setQueryData<Task[]>(['tasks'], (old) => old?.map((row) => row.id === task.id ? task : row))
      queryClient.setQueryData(['tasks', task.id], task)
    },
    onError: (_error, _input, context) => {
      if (context?.previousTasks) queryClient.setQueryData(['tasks'], context.previousTasks)
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['tasks'] })
      void queryClient.invalidateQueries({ queryKey: ['milestoneProgress'] })
    },
  })
  const selected = (id: string): Completion => {
    const task = queryClient.getQueryData<Task[]>(['tasks'])?.find((row) => row.id === id)
      ?? queryClient.getQueryData<Task>(['tasks', id])
    return { id, state: task?.recurringFrequency || task?.status !== 'completed' ? 'completed' : 'pending',
      occurrenceId: task?.recurringFrequency ? task.currentOccurrenceId ?? undefined : undefined,
      needsRefresh: !task || !!task.recurringFrequency && !task.currentOccurrenceId }
  }
  return { ...mutation, mutate: (id: string) => mutation.mutate(selected(id)), mutateAsync: (id: string) => mutation.mutateAsync(selected(id)) }
}

export function useDeleteTask() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (id: string) =>
      apiClient<void>(`/api/tasks/${id}`, { method: 'DELETE' }),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: ['tasks'] })
      const previousTasks = queryClient.getQueryData<Task[]>(['tasks'])

      queryClient.setQueryData<Task[]>(['tasks'], (old) =>
        old?.filter((task) => task.id !== id),
      )

      return { previousTasks }
    },
    onError: (_err, _id, context) => {
      if (context?.previousTasks) {
        queryClient.setQueryData(['tasks'], context.previousTasks)
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] })
      queryClient.invalidateQueries({ queryKey: ['milestoneProgress'] })
    },
  })
}

export function useReorderTasks() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (taskIds: string[]) =>
      apiClient<void>('/api/tasks/reorder', {
        method: 'PATCH',
        body: JSON.stringify({ taskIds }),
      }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] })
    },
  })
}
