import { z } from 'zod';

export const CreateWebhookAutomationSchema = z.object({
  name: z.string().trim().min(1).max(100),
  eventType: z.string().trim().min(1).max(120).regex(/^[a-zA-Z0-9_.:-]+$/),
  message: z.string().trim().min(1).max(160).regex(/^[^\r\n]+$/),
  push: z.boolean().default(false),
}).strict();

export const UpdateWebhookAutomationSchema = CreateWebhookAutomationSchema.partial().extend({
  push: z.boolean().optional(),
  enabled: z.boolean().optional(),
}).strict();

export type WebhookAutomation = z.output<typeof CreateWebhookAutomationSchema> & {
  id: string;
  enabled: boolean;
  hasSecret: boolean;
  verifiedAt: string | null;
  lastDeliveryAt: string | null;
  endpointPath: string;
};
