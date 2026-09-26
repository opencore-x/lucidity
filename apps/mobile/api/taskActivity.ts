import { z } from 'zod';
import { TaskEventSchema, type TaskActivityPage } from '@lucidity/shared';
import { apiClient } from './client';

const pageSchema = z.object({ events: z.array(TaskEventSchema), nextCursor: z.string().nullable() });

export async function getTaskActivity(taskId: string, cursor?: string | null): Promise<TaskActivityPage> {
  const params = new URLSearchParams({ limit: '50' });
  if (cursor) params.set('cursor', cursor);
  return pageSchema.parse(await apiClient<unknown>(`/api/tasks/${taskId}/activity?${params}`));
}
