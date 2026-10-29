import { z } from 'zod';
const targetSchema = z.object({
  kind: z.literal('coding-progress'), accountId: z.uuid(), computerId: z.uuid(),
  requestId: z.uuidv7(), repoId: z.string().min(1).max(200), workerId: z.uuidv7().optional(),
});
export type CodingNotificationTarget = z.infer<typeof targetSchema>;
export function codingNotificationTarget(data: unknown, accountId: string): CodingNotificationTarget | undefined {
  const parsed = targetSchema.safeParse(data);
  return parsed.success && parsed.data.accountId === accountId ? parsed.data : undefined;
}
let viewed: { computerId: string; repoId: string; workerId?: string } | undefined;
export function viewCodingConversation(target: typeof viewed): () => void {
  viewed = target;
  return () => { if (viewed === target) viewed = undefined; };
}
export function viewingCodingNotification(data: unknown): boolean {
  const parsed = targetSchema.safeParse(data);
  return !!(parsed.success && viewed && parsed.data.computerId === viewed.computerId &&
    parsed.data.repoId === viewed.repoId && parsed.data.workerId === viewed.workerId);
}
