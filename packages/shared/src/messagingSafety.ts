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
