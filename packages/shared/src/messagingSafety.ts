import { z } from 'zod';

export const MESSAGE_REPORT_REASONS = ['harassment', 'hate', 'sexual_content', 'violence', 'spam', 'other'] as const;
export const MessageReportSchema = z.object({
  id: z.uuid(),
  messageId: z.uuid(),
  reason: z.enum(MESSAGE_REPORT_REASONS),
  details: z.string().trim().max(2000).default(''),
});
export type MessageReportInput = z.infer<typeof MessageReportSchema>;
export type MessagingSafetyState = { blockedByMe: boolean; canMessage: boolean };

export const CONTENT_REPORT_TYPES = ['profile', 'organization', 'project', 'task', 'comment', 'notification', 'task_event', 'standup'] as const;
export const ContentReportTargetSchema = z.object({
  contentType: z.enum(CONTENT_REPORT_TYPES),
  contentId: z.uuid(),
});
export const ContentReportSchema = MessageReportSchema.omit({ messageId: true }).extend(ContentReportTargetSchema.shape);
export type ContentReportTarget = z.infer<typeof ContentReportTargetSchema>;
export type ContentReportInput = z.infer<typeof ContentReportSchema>;
export type ContentReportPreview = { userId: string | null; evidence: string };
