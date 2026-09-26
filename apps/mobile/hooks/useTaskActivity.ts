import { useInfiniteQuery } from '@tanstack/react-query';
import { getTaskActivity } from '@/api/taskActivity';

export function useTaskActivity(taskId: string) {
  return useInfiniteQuery({
    queryKey: ['task-activity', taskId],
    queryFn: ({ pageParam }) => getTaskActivity(taskId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: !!taskId,
  });
}
