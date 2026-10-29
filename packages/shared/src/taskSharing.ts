import { z } from 'zod';

export const TaskShareTargetSchema = z.object({
  taskId: z.uuid(),
  commentId: z.uuid().optional(),
});

export type TaskShareTarget = z.infer<typeof TaskShareTargetSchema>;

export function taskSharePath({ taskId, commentId }: TaskShareTarget): string {
  const path = `/task/${encodeURIComponent(taskId)}`;
  return commentId ? `${path}?commentId=${encodeURIComponent(commentId)}` : path;
}
