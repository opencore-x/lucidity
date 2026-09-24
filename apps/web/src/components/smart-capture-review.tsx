import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@clerk/clerk-react'
import type { SmartCaptureReview as Review, Task } from '@lucidity/shared'
import { apiClient } from '~/api/client'
import { Button } from './ui/button'

export function SmartCaptureReview({
  task,
  onOpen,
}: {
  task: Task
  onOpen: (id: string) => void
}) {
  const { userId } = useAuth()
  const cache = useQueryClient()
  const query = useQuery({
    queryKey: ['smart-capture', userId, task.id, task.captureRevision],
    queryFn: () => apiClient<Review | null>(`/api/tasks/${task.id}/analysis`),
    enabled: !!userId && !task.id.startsWith('temp-'),
    retry: false,
    refetchInterval: (q) =>
      q.state.dataUpdateCount < 30 &&
      typeof q.state.data?.pollAfterMs === 'number'
        ? q.state.data.pollAfterMs
        : false,
  })
  const decide = useMutation({
    mutationFn: (action: 'apply' | 'dismiss' | 'undo' | 'acknowledge') =>
      apiClient<Task>(`/api/tasks/${task.id}/analysis`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      }),
    onSuccess: (updated) => cache.setQueryData(['tasks', task.id], updated),
    onSettled: () => {
      void cache.invalidateQueries({ queryKey: ['tasks'] })
      void cache.invalidateQueries({
        queryKey: ['smart-capture', userId, task.id],
      })
    },
  })
  const data = query.data
  if (
    !data ||
    !(
      data.status === 'applied' ||
      data.message ||
      (data.status === 'ready' && (data.project || data.date || data.duplicate))
    )
  )
    return null
  return (
    <section
      className="space-y-2 rounded-md border p-3"
      aria-label="Smart suggestions"
    >
      <p className="text-sm font-medium">Smart suggestions</p>
      {data.project && <p className="text-sm">Project: {data.project.name}</p>}
      {data.date && <p className="text-sm">Due: {data.date.label}</p>}
      {data.duplicate && (
        <Button
          variant="link"
          className="h-auto whitespace-normal p-0 text-left"
          onClick={() => onOpen(data.duplicate!.id)}
        >
          Possible duplicate: {data.duplicate.title}
        </Button>
      )}
      {data.message && (
        <p className="text-sm text-muted-foreground">{data.message}</p>
      )}
      <div className="flex gap-2">
        {data.status === 'applied' ? (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={decide.isPending}
              onClick={() => decide.mutate('undo')}
            >
              Undo changes
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={decide.isPending}
              onClick={() => decide.mutate('acknowledge')}
            >
              Done
            </Button>
          </>
        ) : (
          <>
            {data.status === 'ready' && (data.project || data.date) && (
              <Button
                size="sm"
                disabled={decide.isPending}
                onClick={() => decide.mutate('apply')}
              >
                Apply suggestions
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={decide.isPending}
              onClick={() => decide.mutate('dismiss')}
            >
              Dismiss
            </Button>
          </>
        )}
      </div>
      {decide.error && (
        <p role="alert" className="text-sm text-destructive">
          {decide.error.message}
        </p>
      )}
    </section>
  )
}
