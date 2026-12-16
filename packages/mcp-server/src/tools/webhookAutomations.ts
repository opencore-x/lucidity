import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { WebhookAutomation } from '@lucidity/shared';
import { z } from 'zod';
import { API_URL, apiRequest } from '../client.js';

const collection = '/api/webhook-automations';
const inputs = z
  .object({
    name: z.string().trim().min(1).max(100),
    eventType: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[a-zA-Z0-9_.:-]+$/),
    message: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(/^[^\r\n]+$/),
    push: z.boolean().optional(),
  })
  .strict();
const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), input: inputs }).strict(),
  z
    .object({
      action: z.literal('update'),
      id: z.string().uuid(),
      input: inputs.partial().extend({ enabled: z.boolean().optional() }),
    })
    .strict(),
  z.object({ action: z.literal('delete'), id: z.string().uuid() }).strict(),
]);

function withEndpoint(rule: WebhookAutomation) {
  // A paused verification writes verifiedAt without recording an alert delivery.
  const setupState = !rule.hasSecret ? 'needs_secret'
    : !rule.verifiedAt ? 'awaiting_signed_test'
    : rule.enabled ? 'enabled' : 'verified_paused';
  return { ...rule, setupState, endpointUrl: new URL(rule.endpointPath, API_URL).href };
}

function result(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }] };
}

export function registerWebhookAutomationTools(server: McpServer) {
  server.tool(
    'list_webhook_automations',
    'List your account’s hosted webhook automations, callback URLs, enabled state, signed-test status and last Activity delivery. Match the selected ID and check setupState. A paused signed test sets verifiedAt without creating Activity or push. lastDeliveryAt tracks an Activity entry and does not confirm device delivery. Rules run while the computer is offline. Signing secrets are never returned.',
    {},
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    async () =>
      result(
        (await apiRequest<WebhookAutomation[]>(collection)).map(withEndpoint),
      ),
  );

  server.tool(
    'manage_webhook_automation',
    'Create, update, pause, enable or delete an account-owned incoming webhook rule. The sender must use Standard Webhooks or Svix signatures and a JSON type field. Only enabled rules create Activity entries and optional push alerts. List existing rules first. New rules start paused. Give the owner the callback URL, ask them to enter the signing secret in Lucidity Automations outside chat, and have the sender send a signed matching test. List again and check verifiedAt before enabling. Enable only when the user authorizes future alerts. Delete only when requested.',
    { command },
    {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
    async ({ command: change }) => {
      if (change.action === 'delete') {
        await apiRequest(`${collection}/${change.id}`, { method: 'DELETE' });
        return result({ removed: change.id });
      }
      const create = change.action === 'create';
      const rule = await apiRequest<WebhookAutomation>(
        create ? collection : `${collection}/${change.id}`,
        {
          method: create ? 'POST' : 'PATCH',
          body: JSON.stringify(change.input),
        },
      );
      return result(withEndpoint(rule));
    },
  );
}
