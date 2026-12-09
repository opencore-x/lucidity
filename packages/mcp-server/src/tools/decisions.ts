import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { DecisionSetSchema, type DecisionSet } from '@lucidity/shared';

const choice = z.object({
  id: z.string().describe('Short id, for example keep or close'),
  label: z.string().describe('Says what happens, for example "Keep" or "Close task"'),
  effect: z.enum(['none', 'complete_task']).optional().describe('complete_task marks the item\'s task done when the person applies'),
});
const item = z.object({
  id: z.string(),
  title: z.string(),
  taskId: z.string().uuid().optional().describe('Lucidity task id; enables read more, and is required for complete_task'),
  reason: z.string().optional().describe('One or two sentences: why you suggest this'),
  warning: z.string().optional().describe('What is incomplete, unverified or would be lost'),
  detail: z.string().optional().describe('Longer text for read more when there is no task'),
  suggested: z.string().optional().describe('Id of the choice you recommend; omit for a real open question'),
  comment: z.string().optional().describe('Saved on the task if it is completed'),
});
export const presentDecisionsInput = {
  title: z.string().describe('Name of the whole review, for example "Task cleanup"'),
  groups: z.array(z.object({
    id: z.string(),
    title: z.string().describe('For example "Already built"'),
    summary: z.string().optional(),
    choices: z.array(choice).describe('1 to 3 choices shared by the items, most cautious first. Skip is always offered; do not add it'),
    items: z.array(item),
  })),
};

/** Validate the set and give it an id. The chat renders it from this receipt. */
export function decisionReceipt(input: unknown, id: () => string = randomUUID): { type: 'lucidity.decisions'; set: DecisionSet } {
  const result = DecisionSetSchema.safeParse({ ...(input as object), id: id() });
  if (!result.success) throw new Error(result.error.issues.slice(0, 5).map(issue => `${issue.path.join('.') || 'set'}: ${issue.message}`).join('\n'));
  return { type: 'lucidity.decisions', set: result.data };
}

export function registerDecisionTools(server: McpServer) {
  server.tool('present_decisions',
    'Show the person a batch of items to decide as cards in this chat, for example which tasks to close or keep. Use it instead of a long list or table when they need to judge items one by one. Nothing changes until they apply their choices, and the app completes tasks itself. Include a warning whenever something is only partly done or unverified. Send at most 100 items, then end your turn and wait for their answer.',
    presentDecisionsInput,
    { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async (input) => {
      try {
        const receipt = decisionReceipt(input);
        return { content: [{ type: 'text' as const, text: JSON.stringify(receipt) }], structuredContent: receipt };
      } catch (error) {
        return { content: [{ type: 'text' as const, text: (error as Error).message }], isError: true };
      }
    });
}
